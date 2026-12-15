import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMigratedPglite } from "@/lib/db";
import type { Db } from "@/lib/db/port";
import { currentConditions, saveConditions, seed } from "@/lib/store";
import { buildPlan } from "@/lib/strategy/plan";
import { closeTrade, executePlan, monitor, reconcile, tradesByStatus } from "@/lib/exec/trading";
import { mergeConditions } from "@/lib/strategy/conditions";
import { runTick } from "@/lib/jobs/tick";
import { addNews, StrictBroker, stubOpenLinks } from "./_fixtures";
import { FakeBroker } from "../helpers/fake-broker";

delete process.env.SMTP_USER;
process.env.MAIL_MODE = "sandbox";

let db: Db;
beforeEach(async () => {
  db = await createMigratedPglite();
  await seed(db);
  stubOpenLinks();
});
afterEach(() => vi.unstubAllGlobals());

const at = (iso: string) => new Date(iso);

async function openOnePosition(broker: FakeBroker, ticker = "ACME"): Promise<void> {
  broker.setPrice(ticker, 50, 49.8);
  await addNews(db, ticker, `${ticker} raises full year outlook`, `${ticker} raises full year outlook above prior guidance`);
  await buildPlan(db, broker, at("2026-12-15T13:00:00Z"));
  await executePlan(db, broker, at("2026-12-15T14:40:00Z"));
  await reconcile(db, broker, at("2026-12-15T14:41:00Z"));
}

describe("RT-EXEC-1 crash after the order was sent but before the database was updated", () => {
  it("the next tick must adopt the order that already exists, not mark the trade failed and orphan the shares", async () => {
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    await addNews(db, "ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance");
    await buildPlan(db, broker, at("2026-12-15T13:00:00Z"));
    const [t] = await tradesByStatus(db, ["planned"]);
    // Tick A reached Alpaca (the order filled) and then died before `update anchor.trades set status = 'submitted'`.
    await broker.submitOrder({ symbol: "ACME", side: "buy", qty: 80, type: "market", timeInForce: "day", clientOrderId: `al-${t.id}-buy` });
    expect(broker.pos.ACME?.qty).toBe(80);
    // Tick B (or the same tick, re-run) sees the trade still 'planned' and sends it again.
    await executePlan(db, broker, at("2026-12-15T14:41:00Z"));
    await reconcile(db, broker, at("2026-12-15T14:42:00Z"));
    const after = (await db.query<{ status: string }>("select status from anchor.trades where id = $1", [t.id]))[0].status;
    // Desired: the trade is tracked (open) so it is sold on schedule. Actual: 'failed', while 80 shares are held forever.
    expect(["submitted", "open"]).toContain(after);
    expect(broker.pos.ACME?.qty).toBe(80);
  });
});

describe("RT-EXEC-2 overlapping ticks (the 100 s lease expires while a slow tick is still running)", () => {
  it("two executePlan calls racing must not leave a held position with a trade marked failed", async () => {
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    await addNews(db, "ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance");
    await buildPlan(db, broker, at("2026-12-15T13:00:00Z"));
    await Promise.all([executePlan(db, broker, at("2026-12-15T14:40:00Z")), executePlan(db, broker, at("2026-12-15T14:40:00Z"))]);
    await reconcile(db, broker, at("2026-12-15T14:41:00Z"));
    const rows = await db.query<{ status: string }>("select status from anchor.trades");
    const buys = broker.orders.filter((o) => o.side === "buy").length;
    expect(buys).toBe(1);
    // A position exists, so exactly one trade row must be tracking it.
    expect(Object.keys(broker.pos).length).toBe(1);
    expect(rows.filter((r) => ["open", "submitted"].includes(r.status)).length).toBe(1);
  });
});

describe("RT-EXEC-3 lowering the cap by email while positions are held", () => {
  it("existing positions above the new cap must be trimmed even though a resting stop reserves the shares", async () => {
    const broker = new StrictBroker();
    await openOnePosition(broker);
    const open = await tradesByStatus(db, ["open"]);
    expect(open.length).toBe(1);
    expect(open[0].protectiveOrderId).toBeTruthy();

    // Karthik: "no stock above 3%" (exactly what the code would save for that email).
    const cur = await currentConditions(db, at("2026-12-15T15:00:00Z"));
    const merged = mergeConditions(cur.params, { maxPositionPct: 3 });
    await saveConditions(db, merged.next, merged.changes.join(" "), "email", null, at("2026-12-15T15:00:00Z"));

    await monitor(db, broker, at("2026-12-15T15:05:00Z"));
    await monitor(db, broker, at("2026-12-15T15:06:00Z"));
    const eq = (await broker.account()).equity;
    const share = ((broker.pos.ACME?.qty ?? 0) * 50) / eq;
    // Desired: <= 3% (plus rounding). Actual: still ~4.5%, and the audit log fills with failed trims every minute.
    expect(share).toBeLessThanOrEqual(0.0305);
  });
});

describe("RT-EXEC-4 the protective stop cannot be cancelled at exit time", () => {
  it("the time-limit sell must still happen (or the trade must not be parked as 'closing' on the stop's own order id)", async () => {
    const broker = new StrictBroker();
    await openOnePosition(broker);
    broker.cancelFails = true; // Alpaca hiccup at 15:40 on the last day
    const forced = at("2026-12-17T20:41:00Z"); // Thursday 15:41 NY, the last allowed day
    await monitor(db, broker, forced);
    await monitor(db, broker, at("2026-12-17T20:42:00Z"));
    await reconcile(db, broker, at("2026-12-17T20:43:00Z"));
    await monitor(db, broker, at("2026-12-17T20:50:00Z"));
    broker.cancelFails = false;
    await monitor(db, broker, at("2026-12-17T20:55:00Z"));
    // After the hiccup clears the position should be sold before the close. Actual: trade stuck in 'closing', shares still held.
    expect(broker.pos.ACME).toBeUndefined();
  });
});

describe("RT-EXEC-5 exit order rejected by the broker", () => {
  it("a rejected exit leaves the trade open and it is retried on the next tick (held up)", async () => {
    const broker = new FakeBroker();
    await openOnePosition(broker);
    // Alpaca rejects the first sell (e.g. a halt), then accepts.
    const orig = broker.submitOrder.bind(broker);
    let n = 0;
    broker.submitOrder = async (o) => {
      if (o.side === "sell" && o.type === "market" && n++ === 0) throw new Error("Alpaca POST /v2/orders failed: HTTP 403 asset halted");
      return orig(o);
    };
    await monitor(db, broker, at("2026-12-17T20:41:00Z"));
    expect(broker.pos.ACME).toBeDefined();
    await monitor(db, broker, at("2026-12-17T20:42:00Z"));
    await reconcile(db, broker, at("2026-12-17T20:43:00Z"));
    expect(broker.pos.ACME).toBeUndefined();
    expect((await tradesByStatus(db, ["closed"])).length).toBe(1);
  });
});

describe("RT-EXEC-6 no plan means no report", () => {
  it("a data outage at 07:30 must not cost the daily email (the brief wants a report even on a quiet day)", async () => {
    class DownBroker extends FakeBroker {
      async snapshots(): Promise<never> {
        throw new Error("Alpaca request failed after retries: HTTP 503");
      }
    }
    const broker = new DownBroker();
    await addNews(db, "ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance");
    for (const t of ["12:31", "13:16", "14:00", "14:59", "17:00", "20:00", "23:30"]) await runTick(db, broker, at(`2026-12-15T${t}:00Z`));
    const reports = await db.query("select 1 from anchor.emails where kind = 'daily_report'");
    expect(reports.length).toBe(1);
  });
  it("a first tick of the day after 10:00 New York (late scheduler) must still produce a report", async () => {
    const broker = new FakeBroker();
    await runTick(db, broker, at("2026-12-15T15:30:00Z")); // 10:30 NY
    await runTick(db, broker, at("2026-12-15T17:00:00Z"));
    const reports = await db.query("select 1 from anchor.emails where kind = 'daily_report'");
    expect(reports.length).toBe(1);
  });
  it("with the broker not configured at all, a report is still expected", async () => {
    await runTick(db, null, at("2026-12-15T13:20:00Z"));
    const reports = await db.query("select 1 from anchor.emails where kind = 'daily_report'");
    expect(reports.length).toBe(1);
  });
});

describe("RT-EXEC-7 pilot window and three-day rule dates (documentation tests, these should pass)", () => {
  it("a Friday entry runs to Tuesday by the three-day rule, but the pilot end (Mon 21 Dec) sells it earlier", async () => {
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    await addNews(db, "ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance", "guidance_raise", 3, "alpaca_news", 0.9, at("2026-12-18T13:00:00Z"));
    await buildPlan(db, broker, at("2026-12-18T13:00:00Z"), { tradeDate: "2026-12-18" });
    await executePlan(db, broker, at("2026-12-18T14:40:00Z"));
    for (const o of broker.orders) o.filledAt = "2026-12-18T14:40:30Z"; // the fake stamps the real clock; pin it to the scenario day
    await reconcile(db, broker, at("2026-12-18T14:41:00Z"));
    const [t] = await tradesByStatus(db, ["open"]);
    expect(t.exitBy).toBe("2026-12-22");
    await monitor(db, broker, at("2026-12-21T20:41:00Z")); // Monday 15:41 NY
    await reconcile(db, broker, at("2026-12-21T20:42:00Z"));
    expect((await tradesByStatus(db, ["closed"])).length).toBe(1);
  });
  it("closeTrade never sells more than is held", async () => {
    const broker = new StrictBroker();
    await openOnePosition(broker);
    const [t] = await tradesByStatus(db, ["open"]);
    broker.pos.ACME.qty = 10; // someone sold most of it elsewhere
    await closeTrade(db, broker, t, "time_limit", "");
    expect(broker.orders.filter((o) => o.side === "sell" && o.type === "market").every((o) => o.qty <= 10)).toBe(true);
  });
});
