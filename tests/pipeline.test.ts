import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMigratedPglite } from "@/lib/db";
import type { Db } from "@/lib/db/port";
import { seed, currentConditions } from "@/lib/store";
import { buildPlan } from "@/lib/strategy/plan";
import { executePlan, learn, monitor, reconcile, tradesByStatus } from "@/lib/exec/trading";
import { FakeBroker } from "./helpers/fake-broker";

let db: Db;
let broker: FakeBroker;

async function addNews(ticker: string, title: string, quote: string, type = "guidance_raise", hoursAgo = 3, source = "alpaca_news", conf = 0.9) {
  const nw = await db.query<{ id: number }>(
    "insert into anchor.news_items (source_id, url, title, summary, published_at, tickers, content_hash, processed) values ($1,$2,$3,$4,$5,$6,$7,true) returning id",
    [source, `https://example.com/${ticker}/${Math.random()}`, title, quote, new Date(Date.now() - hoursAgo * 3600_000).toISOString(), [ticker], `${ticker}-${Math.random()}`],
  );
  await db.query("insert into anchor.events (news_id, ticker, company, sector, event_type, direction, magnitude, confidence, quote, model, rules_agree, injection_flag) values ($1,$2,$3,'technology',$4,'up',0.8,$5,$6,'test',true,false)", [nw[0].id, ticker, `${ticker} Inc`, type, conf, quote]);
}

beforeEach(async () => {
  db = await createMigratedPglite();
  await seed(db);
  broker = new FakeBroker();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("<html><head><title>ACME raises full year outlook | BOLT wins contract | RUN raises outlook | DEAD raises outlook</title></head><body>ACME BOLT CORE wins a contract, raises full year outlook, guidance raise, acme corp bolt corp</body></html>", { status: 200, headers: { "content-type": "text/html" } })));
});
afterEach(() => vi.unstubAllGlobals());

describe("plan, execute, reconcile, exit, learn", () => {
  it("runs the whole life of a trade within the rules", async () => {
    for (const [t, p] of [["ACME", 50], ["BOLT", 80], ["CORE", 20]] as const) broker.setPrice(t, p, p * 0.995);
    await addNews("ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance");
    await addNews("BOLT", "BOLT wins contract", "BOLT wins a $2 billion contract with the Navy", "contract_win");
    const now = new Date("2026-12-15T13:00:00Z"); // 08:00 NY, before the open
    const plan = await buildPlan(db, broker, now);
    expect(plan.tradeDate).toBe("2026-12-15");
    expect(plan.chosen).toBe(2);
    const planned = await tradesByStatus(db, ["planned"]);
    expect(planned.every((t) => t.exitBy === "2026-12-17")).toBe(true);

    const rep = await executePlan(db, broker, new Date("2026-12-15T14:40:00Z"));
    expect(rep.placed).toBe(2);
    const r1 = await reconcile(db, broker, new Date("2026-12-15T14:41:00Z"));
    expect(r1.opened).toBe(2);
    const open = await tradesByStatus(db, ["open"]);
    expect(open.length).toBe(2);
    expect(open.every((t) => t.protectiveOrderId)).toBe(true);
    // never more than 10% in one stock, cash never below the reserve
    const acct = await broker.account();
    for (const p of await broker.positions()) expect(p.marketValue / acct.equity).toBeLessThan(0.1);
    expect(broker.cash).toBeGreaterThan(acct.equity * 0.15);

    // BOLT's stop is hit at the broker: our record follows it.
    const bolt = open.find((t) => t.ticker === "BOLT")!;
    broker.setPrice("BOLT", (bolt.stopPrice ?? 77) - 0.5);
    const r2 = await reconcile(db, broker, new Date("2026-12-15T16:00:00Z"));
    expect(r2.closed).toBe(1);

    // ACME reaches the end of its allowed days: it is sold before the close of Thursday.
    broker.setPrice("ACME", 51);
    const m = await monitor(db, broker, new Date("2026-12-17T20:45:00Z"));
    expect(m.exits).toBe(1);
    await reconcile(db, broker, new Date("2026-12-17T20:46:00Z"));
    expect((await tradesByStatus(db, ["open", "closing"])).length).toBe(0);
    expect(Object.keys(broker.pos).length).toBe(0);

    // The source behind a losing trade and a winning trade both move; the stop-out costs trust.
    const before = await db.query<{ alpha: string; beta: string }>("select alpha, beta from anchor.sources where id = 'alpaca_news'");
    const learned = await learn(db);
    expect(learned).toBe(2);
    const after = await db.query<{ alpha: string; beta: string }>("select alpha, beta from anchor.sources where id = 'alpaca_news'");
    expect(Number(after[0].beta)).toBeGreaterThan(Number(before[0].beta));
    expect(Number(after[0].alpha)).toBeGreaterThan(Number(before[0].alpha));
  });

  it("a quiet day is explained, not forced", async () => {
    broker.setPrice("ACME", 50, 50);
    await addNews("ACME", "ACME opinion piece", "Should you buy ACME", "other_positive", 3, "yahoo_finance", 0.2);
    const plan = await buildPlan(db, broker, new Date("2026-12-15T13:00:00Z"));
    expect(plan.quiet).toBe(true);
    expect(plan.summary).toMatch(/No trade planned/);
  });

  it("does not chase a stock that already ran, nor a dead link", async () => {
    broker.setPrice("RUN", 100, 80); // +25%
    await addNews("RUN", "RUN raises outlook", "RUN raises outlook for the year");
    const plan = await buildPlan(db, broker, new Date("2026-12-15T13:00:00Z"));
    expect(plan.quiet).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    broker.setPrice("DEAD", 40, 40);
    await addNews("DEAD", "DEAD raises outlook", "DEAD raises outlook for the year");
    const p2 = await buildPlan(db, broker, new Date("2026-12-15T13:00:00Z"), { force: true });
    expect(p2.quiet).toBe(true);
  });

  it("a paused condition stops buying at the open even if a plan exists", async () => {
    broker.setPrice("ACME", 50, 49.8);
    await addNews("ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance");
    await buildPlan(db, broker, new Date("2026-12-15T13:00:00Z"));
    const cond = await currentConditions(db);
    const { saveConditions } = await import("@/lib/store");
    await saveConditions(db, { ...cond.params, tradingEnabled: false }, "paused", "email", null, new Date("2026-12-15T13:30:00Z"));
    const rep = await executePlan(db, broker, new Date("2026-12-15T14:40:00Z"));
    expect(rep.placed).toBe(0);
    expect(broker.orders.length).toBe(0);
  });

  it("a broker refusal is recorded, never retried blindly", async () => {
    broker.setPrice("ACME", 50, 49.8);
    await addNews("ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance");
    await buildPlan(db, broker, new Date("2026-12-15T13:00:00Z"));
    broker.failNextSubmit = true;
    const rep = await executePlan(db, broker, new Date("2026-12-15T14:40:00Z"));
    expect(rep.placed).toBe(0);
    expect((await tradesByStatus(db, ["failed"])).length).toBe(1);
  });
  it("a later pass adds fresh news to today's plan and buys it, within the daily allowance", async () => {
    broker.setPrice("ACME", 50, 49.8);
    broker.setPrice("BOLT", 80, 79.5);
    await addNews("ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance");
    await buildPlan(db, broker, new Date("2026-12-15T13:00:00Z"));
    await executePlan(db, broker, new Date("2026-12-15T14:40:00Z"));
    await addNews("BOLT", "BOLT wins contract", "BOLT wins a $2 billion contract with the Navy", "contract_win", 0.5);
    const r = await buildPlan(db, broker, new Date("2026-12-15T15:45:00Z"), { tradeDate: "2026-12-15", append: true });
    expect(r.chosen).toBe(1);
    expect((await db.query("select 1 from anchor.plans")).length).toBe(1);
    const ex = await executePlan(db, broker, new Date("2026-12-15T15:50:00Z"));
    expect(ex.placed).toBe(1);
    expect(broker.orders.filter((o) => o.side === "buy").length).toBe(2);
    // Running the same pass again finds nothing new and buys nothing twice.
    const again = await buildPlan(db, broker, new Date("2026-12-15T16:20:00Z"), { tradeDate: "2026-12-15", append: true });
    expect(again.chosen).toBe(0);
  });
});

import { headlineConflict } from "@/lib/strategy/plan";
describe("headline versus reading cross-check", () => {
  it("refuses readings that the plain headline contradicts", () => {
    expect(headlineConflict("Pfizer Reaffirms Full-Year 2026 Guidance and Provides Full-Year 2027 Guidance", "guidance_raise")).toMatch(/reaffirms/);
    expect(headlineConflict("AstraZeneca to Acquire Rhythm Pharmaceuticals for Up to $11.2 Billion", "acquisition_target")).toMatch(/buyer/);
    expect(headlineConflict("US Stock Futures Rise After Oracle Earnings Beat as Investors Await Inflation Data and Bitcoin Falls: Dow Jones, S&P, Nasdaq", "earnings_beat")).toMatch(/roundup/);
  });
  it("lets genuine ones through", () => {
    expect(headlineConflict("Acme Raises Full-Year Guidance", "guidance_raise")).toBeNull();
    expect(headlineConflict("Rhythm Pharmaceuticals to be acquired by AstraZeneca for $11.2 billion", "acquisition_target")).toBeNull();
    expect(headlineConflict("Cummins Approves $3 Billion Share Repurchase Program", "buyback")).toBeNull();
    expect(headlineConflict("Pfizer raises full-year guidance and reaffirms dividend", "guidance_raise")).toBeNull();
  });
});
