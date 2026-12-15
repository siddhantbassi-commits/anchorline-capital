import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMigratedPglite } from "@/lib/db";
import type { Db } from "@/lib/db/port";
import { seed } from "@/lib/store";
import { runTick } from "@/lib/jobs/tick";
import { tradesByStatus } from "@/lib/exec/trading";
import { FakeBroker } from "./helpers/fake-broker";

let db: Db;
let broker: FakeBroker;
delete process.env.SMTP_USER;
process.env.MAIL_MODE = "sandbox";

beforeEach(async () => {
  db = await createMigratedPglite();
  await seed(db);
  broker = new FakeBroker();
  broker.setPrice("ACME", 50, 49.8);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("<rss><channel></channel></rss><html><head><title>ACME raises full year outlook</title></head> ACME acme raises full year outlook above prior guidance</html>", { status: 200, headers: { "content-type": "text/html" } })));
  const nw = await db.query<{ id: number }>("insert into anchor.news_items (source_id, url, title, summary, published_at, tickers, content_hash, processed) values ('alpaca_news','https://example.com/a','ACME raises full year outlook','ACME raises full year outlook above prior guidance', now() - interval '3 hours', '{ACME}', 'h1', true) returning id");
  await db.query("insert into anchor.events (news_id, ticker, company, sector, event_type, direction, magnitude, confidence, quote, model, rules_agree) values ($1,'ACME','Acme Corp','technology','guidance_raise','up',0.8,0.9,'ACME raises full year outlook above prior guidance','t',true)", [nw[0].id]);
});
afterEach(() => vi.unstubAllGlobals());

const at = (iso: string) => new Date(iso);

describe("the day's clock", () => {
  it("plans at 07:30, reports at 08:15, buys after 09:35, exits on a stop, learns after the close, each exactly once", async () => {
    await runTick(db, broker, at("2026-12-15T12:20:00Z")); // 07:20 NY: too early
    expect((await db.query("select 1 from anchor.plans")).length).toBe(0);

    await runTick(db, broker, at("2026-12-15T12:31:00Z")); // 07:31
    await runTick(db, broker, at("2026-12-15T12:32:00Z"));
    expect((await db.query("select 1 from anchor.plans")).length).toBe(1);
    expect((await tradesByStatus(db, ["planned"])).length).toBe(1);
    expect((await db.query("select 1 from anchor.emails where kind = 'daily_report'")).length).toBe(0);

    await runTick(db, broker, at("2026-12-15T13:16:00Z")); // 08:16
    await runTick(db, broker, at("2026-12-15T13:17:00Z"));
    const rep = await db.query<{ subject: string; body: string }>("select subject, body from anchor.emails where kind = 'daily_report'");
    expect(rep.length).toBe(1);
    expect(rep[0].body).toMatch(/ACME/);
    expect(rep[0].body).toMatch(/Link: https:\/\/example.com\/a/);

    await runTick(db, broker, at("2026-12-15T14:33:00Z")); // 09:33: before 09:35, no orders
    expect(broker.orders.length).toBe(0);
    await runTick(db, broker, at("2026-12-15T14:36:00Z")); // 09:36
    expect(broker.orders.filter((o) => o.side === "buy").length).toBe(1);
    await runTick(db, broker, at("2026-12-15T14:37:00Z"));
    expect(broker.orders.filter((o) => o.side === "buy").length).toBe(1); // never twice
    expect((await tradesByStatus(db, ["open"])).length).toBe(1);

    broker.setPrice("ACME", 47.5); // through the stop: the broker's resting stop fires
    await runTick(db, broker, at("2026-12-15T16:00:00Z"));
    expect((await tradesByStatus(db, ["closed"])).length).toBe(1);

    await runTick(db, broker, at("2026-12-15T21:06:00Z")); // 16:06 NY
    const tr = await db.query<{ alpha: string }>("select alpha from anchor.sources where id = 'alpaca_news'");
    expect(Number(tr[0].alpha)).toBe(2); // a loss: alpha unchanged, beta grew
    expect((await db.query("select 1 from anchor.source_trust_log")).length).toBe(1);
  });

  it("a catch-up tick after a missed morning still plans and reports, and never trades on a weekend or outside the window", async () => {
    await runTick(db, broker, at("2026-12-15T13:40:00Z")); // 08:40 NY, first tick of the day
    expect((await db.query("select 1 from anchor.plans")).length).toBe(1);
    expect((await db.query("select 1 from anchor.emails where kind = 'daily_report'")).length).toBe(1);

    await runTick(db, broker, at("2026-12-19T13:40:00Z")); // Saturday
    expect((await db.query("select 1 from anchor.plans")).length).toBe(1);
    await runTick(db, broker, at("2026-12-22T13:40:00Z")); // after the pilot end
    expect((await db.query("select 1 from anchor.plans")).length).toBe(1);
  });

  it("without broker keys it still ingests and does not crash", async () => {
    const r = await runTick(db, null, at("2026-12-15T12:31:00Z"));
    expect(r.errors.some((e) => e.startsWith("broker"))).toBe(true);
  });

  it("a stale position past its last allowed day is sold on the next tick even if the day was missed", async () => {
    await runTick(db, broker, at("2026-12-15T12:31:00Z"));
    await runTick(db, broker, at("2026-12-15T14:36:00Z"));
    expect((await tradesByStatus(db, ["open"])).length).toBe(1);
    await runTick(db, broker, at("2026-12-18T15:00:00Z")); // Friday 10:00 NY, one day after the Thursday limit
    await runTick(db, broker, at("2026-12-18T15:01:00Z"));
    expect((await tradesByStatus(db, ["closed"])).length).toBe(1);
    expect(Object.keys(broker.pos).length).toBe(0);
  });
});
