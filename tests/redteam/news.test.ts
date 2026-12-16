import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMigratedPglite } from "@/lib/db";
import type { Db } from "@/lib/db/port";
import { seed } from "@/lib/store";
import { ingestAll, keepItem } from "@/lib/news/ingest";
import { buildPlan } from "@/lib/strategy/plan";
import { executePlan, tradesByStatus } from "@/lib/exec/trading";
import { verifyUrl } from "@/lib/news/verify";
import { nameMatches } from "@/lib/news/text";
import { runTick } from "@/lib/jobs/tick";
import { addNews, stubOpenLinks } from "./_fixtures";
import { FakeBroker } from "../helpers/fake-broker";

delete process.env.SMTP_USER;
process.env.MAIL_MODE = "sandbox";

let db: Db;
beforeEach(async () => {
  db = await createMigratedPglite();
  await seed(db);
  stubOpenLinks();
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.ALPACA_KEY_ID;
  delete process.env.ALPACA_SECRET_KEY;
  delete process.env.TRADING_MODE;
});
const at = (iso: string) => new Date(iso);

describe("RT-NEWS-1 a feed item with garbage fields", () => {
  it("[FINDING] one Alpaca news item with no created_at must not stop ingestion of the good items (or of every later source)", async () => {
    process.env.ALPACA_KEY_ID = "test";
    process.env.ALPACA_SECRET_KEY = "test";
    const good = { headline: "ACME raises full year outlook (NASDAQ: ACME)", summary: "ACME raises full year outlook", url: "https://example.com/good", created_at: new Date().toISOString(), symbols: ["ACME"] };
    const bad = { headline: "BOLT wins contract", summary: "", url: "https://example.com/bad", symbols: ["BOLT"] }; // created_at missing
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ news: [good, bad], next_page_token: null }), { status: 200, headers: { "content-type": "application/json" } })));
    const r = await ingestAll(db, Date.now(), ["alpaca_news"]);
    expect(r.perSource[0].ok).toBe(true);
    expect((await db.query("select 1 from anchor.news_items where url = 'https://example.com/good'")).length).toBe(1);
  });
  it("keepItem drops future-dated and stale items (documentation, should pass)", () => {
    const base = { sourceId: "x", url: "https://e.com", title: "ACME raises outlook", summary: "", tickers: ["ACME"] };
    expect(keepItem({ ...base, publishedAt: new Date(Date.now() + 3600_000) })).toBe(false);
    expect(keepItem({ ...base, publishedAt: new Date(Date.now() - 72 * 3600_000) })).toBe(false);
  });
});

describe("RT-NEWS-2 undated and mis-attributed news", () => {
  it("[FINDING, minor] an item with no publication date must not be treated as fresh and traded", async () => {
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    const nw = await db.query<{ id: number }>("insert into anchor.news_items (source_id, url, title, summary, published_at, tickers, content_hash, processed) values ('prnewswire','https://example.com/undated','ACME raises full year outlook','ACME raises full year outlook above prior guidance', null, '{ACME}', 'u1', true) returning id");
    await db.query("insert into anchor.events (news_id, ticker, company, sector, event_type, direction, magnitude, confidence, quote, model, rules_agree, injection_flag) values ($1,'ACME','Acme','technology','guidance_raise','up',0.8,0.9,'ACME raises full year outlook above prior guidance','t',true,false)", [nw[0].id]);
    const plan = await buildPlan(db, broker, at("2026-12-15T13:00:00Z"));
    expect(plan.chosen).toBe(0);
  });
  it("[FINDING, minor] 'Bank of Japan raises rates' pinned on BAC (Bank of America) passes the company-name check", async () => {
    const broker = new FakeBroker();
    broker.setPrice("BAC", 40, 39.9);
    broker.asset = async (symbol: string) => ({ symbol, tradable: true, status: "active", exchange: "NYSE", name: "Bank of America Corporation Common Stock" });
    stubOpenLinks("Bank of Japan raises key rate to highest in 17 years");
    await addNews(db, "BAC", "Bank of Japan raises key rate to highest in 17 years", "Bank of Japan raises key rate to highest in 17 years, lifting the outlook for lenders", "guidance_raise");
    const plan = await buildPlan(db, broker, at("2026-12-15T13:00:00Z"));
    expect(plan.chosen).toBe(0);
    expect(nameMatches("Bank of America Corporation Common Stock", "BAC", "Bank of Japan raises key rate")).toBe(false);
  });
  it("two feeds, two headlines, one story, one ticker: only one trade is planned (documentation, should pass)", async () => {
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    stubOpenLinks("ACME raises full year outlook | Acme lifts FY guidance after strong quarter");
    await addNews(db, "ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance", "guidance_raise", 3, "alpaca_news");
    await addNews(db, "ACME", "Acme lifts FY guidance after strong quarter", "Acme lifts FY guidance after strong quarter, raises full year outlook", "guidance_raise", 2, "prnewswire");
    const plan = await buildPlan(db, broker, at("2026-12-15T13:00:00Z"));
    expect(plan.chosen).toBe(1);
  });
  it("[FINDING, minor] if the best item for a ticker has a dead link, the next-best item for the same ticker is still considered", async () => {
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (String(u).includes("/dead") ? new Response("gone", { status: 404 }) : new Response("<html><head><title>ACME raises full year outlook</title></head><body>ACME raises full year outlook</body></html>", { status: 200, headers: { "content-type": "text/html" } }))));
    const a = await addNews(db, "ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance", "guidance_raise", 1);
    await db.query("update anchor.news_items set url = 'https://example.com/dead' where id = $1", [a]); // fresher and stronger, but dead
    await addNews(db, "ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance", "guidance_raise", 6);
    const plan = await buildPlan(db, broker, at("2026-12-15T13:00:00Z"));
    expect(plan.chosen).toBe(1);
  });
  it("low-liquidity stock is refused at planning time (documentation, should pass)", async () => {
    const broker = new FakeBroker();
    broker.setPrice("TINY", 12, 11.9);
    broker.volume.TINY = 2e6;
    await addNews(db, "TINY", "TINY raises full year outlook", "TINY raises full year outlook above prior guidance");
    const plan = await buildPlan(db, broker, at("2026-12-15T13:00:00Z"));
    expect(plan.chosen).toBe(0);
  });
});

describe("RT-NEWS-3 link verification", () => {
  const ok = (status: number, body = "", type = "text/html") => (async () => new Response(body, { status, headers: { "content-type": type } })) as unknown as typeof fetch;
  it("[FINDING, minor] a 403 from an arbitrary, unknown host is accepted as a verified link (the BOT_BLOCKED_OK allow-list in verify.ts is never used)", async () => {
    const r = await verifyUrl("https://totally-made-up-news.biz/acme-raises-guidance", "ACME raises full year outlook", "ACME", ok(403));
    expect(r.ok).toBe(false);
  });
  it("a dead link, a stock page and an unrelated article are refused (documentation, should pass)", async () => {
    expect((await verifyUrl("https://example.com/a", "ACME raises full year outlook", "ACME", ok(404))).ok).toBe(false);
    expect((await verifyUrl("https://example.com/quote/ACME", "ACME raises full year outlook", "ACME", ok(200, "<title>ACME quote</title>"))).ok).toBe(false);
    expect((await verifyUrl("https://example.com/b", "ACME raises full year outlook", "ACME", ok(200, "<title>Ten best pasta recipes</title> pasta"))).ok).toBe(false);
  });
});

describe("RT-NEWS-4 TRADING_MODE=dry-run", () => {
  it("[FINDING, nit] docs/ENVIRONMENT.md promises a dry-run mode, but orders are still sent", async () => {
    process.env.TRADING_MODE = "dry-run";
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    await addNews(db, "ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance");
    await buildPlan(db, broker, at("2026-12-15T13:00:00Z"));
    await executePlan(db, broker, at("2026-12-15T14:40:00Z"));
    expect(broker.orders.length).toBe(0);
    expect((await tradesByStatus(db, ["planned"])).length + (await tradesByStatus(db, ["cancelled"])).length).toBeGreaterThan(0);
  });
});

describe("RT-NEWS-5 pilot window", () => {
  it("[INFO] Monday 14 Dec (the first day in the brief) is outside PILOT_START_DATE=2026-12-15; Friday 18 Dec (the last trading day before the confirmed end, Sun 20 Dec) is planned, and Monday 21 Dec is not", async () => {
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    await addNews(db, "ACME", "ACME raises full year outlook", "ACME raises full year outlook above prior guidance", "guidance_raise", 3, "alpaca_news", 0.9, at("2026-12-14T13:00:00Z"));
    await runTick(db, broker, at("2026-12-14T13:00:00Z"));
    const mon14 = (await db.query("select 1 from anchor.plans where trade_date = '2026-12-14'")).length;
    await runTick(db, broker, at("2026-12-18T13:00:00Z"));
    const fri18 = (await db.query("select 1 from anchor.plans where trade_date = '2026-12-18'")).length;
    await runTick(db, broker, at("2026-12-21T13:00:00Z"));
    const mon21 = (await db.query("select 1 from anchor.plans where trade_date = '2026-12-21'")).length;
    console.log(`RT-NEWS-5: plan on Mon 14 Dec: ${mon14}; Fri 18 Dec: ${fri18}; Mon 21 Dec: ${mon21}`);
    // 14 Dec was missed and cannot be replayed. Mesa confirmed on 16 Dec that the pilot runs until Sunday 20 Dec (PILOT_END_DATE), so Friday 18 Dec is the last session.
    expect(mon14).toBe(0);
    expect(fri18).toBe(1);
    expect(mon21).toBe(0);
  });
});
