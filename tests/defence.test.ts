import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMigratedPglite } from "@/lib/db";
import type { Db } from "@/lib/db/port";
import { seed } from "@/lib/store";
import { buildPlan, MAX_PER_THEME } from "@/lib/strategy/plan";
import { verifyUrl } from "@/lib/news/verify";
import { getTrades } from "@/lib/views";
import { FakeBroker } from "./helpers/fake-broker";

let db: Db;
let broker: FakeBroker;

async function addNews(ticker: string, sector: string, url?: string) {
  const nw = await db.query<{ id: number }>(
    "insert into anchor.news_items (source_id, url, title, summary, published_at, tickers, content_hash, processed) values ('alpaca_news',$1,$2,$3,$4,$5,$6,true) returning id",
    [url ?? `https://example.com/${ticker}/${Math.random()}`, `${ticker} raises full year outlook`, `${ticker} raises full year outlook above prior guidance`, new Date(Date.now() - 3 * 3600_000).toISOString(), [ticker], `${ticker}-${Math.random()}`],
  );
  await db.query("insert into anchor.events (news_id, ticker, company, sector, event_type, direction, magnitude, confidence, quote, model, rules_agree, injection_flag) values ($1,$2,$3,$4,'guidance_raise','up',0.8,0.9,$5,'test',true,false)", [nw[0].id, ticker, `${ticker} Inc`, sector, `${ticker} raises full year outlook above prior guidance`]);
}

const PAGE = "<html><head><title>ACME raises full year outlook | BOLT raises full year outlook | CORE raises full year outlook | DELT raises full year outlook</title></head><body>acme bolt core delt raises full year outlook guidance</body></html>";

beforeEach(async () => {
  db = await createMigratedPglite();
  await seed(db);
  broker = new FakeBroker();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(PAGE, { status: 200, headers: { "content-type": "text/html" } })));
});
afterEach(() => vi.unstubAllGlobals());

describe("one idea is not counted several times", () => {
  it("allows at most MAX_PER_THEME trades on the same kind of news in the same sector", async () => {
    for (const t of ["ACME", "BOLT", "CORE", "DELT"]) {
      broker.setPrice(t, 50, 49.8);
      await addNews(t, "real estate");
    }
    const plan = await buildPlan(db, broker, new Date("2026-12-15T13:00:00Z"));
    expect(plan.chosen).toBe(MAX_PER_THEME);
    const why = await db.query("select skipped from anchor.plans");
    expect(JSON.stringify(why)).toContain("same kind of news in the same sector");
  });

  it("does not limit different sectors", async () => {
    const sectors = ["real estate", "technology", "energy", "healthcare"];
    for (const [i, t] of ["ACME", "BOLT", "CORE", "DELT"].entries()) {
      broker.setPrice(t, 50, 49.8);
      await addNews(t, sectors[i]);
    }
    const plan = await buildPlan(db, broker, new Date("2026-12-15T13:00:00Z"));
    expect(plan.chosen).toBe(4);
  });

  it("counts trades already open or planned in the same theme", async () => {
    broker.setPrice("ACME", 50, 49.8);
    broker.setPrice("BOLT", 50, 49.8);
    await addNews("ACME", "real estate");
    await addNews("BOLT", "real estate");
    await buildPlan(db, broker, new Date("2026-12-15T13:00:00Z"));
    for (const t of ["CORE", "DELT"]) {
      broker.setPrice(t, 50, 49.8);
      await addNews(t, "real estate");
    }
    const again = await buildPlan(db, broker, new Date("2026-12-15T15:00:00Z"), { append: true });
    expect(again.chosen).toBe(0);
  });
});

describe("link check receipt", () => {
  it("marks a publisher that blocks scripts as blocked, and a normal page as open", async () => {
    const blocked = await verifyUrl("https://www.marketscreener.com/news/acme-1", "ACME raises full year outlook", "ACME", (async () => new Response("no", { status: 403 })) as unknown as typeof fetch);
    expect(blocked.ok).toBe(true);
    expect(blocked.access).toBe("blocked");
    const open = await verifyUrl("https://example.com/acme", "ACME raises full year outlook", "ACME", (async () => new Response(PAGE, { status: 200, headers: { "content-type": "text/html" } })) as unknown as typeof fetch);
    expect(open.ok).toBe(true);
    expect(open.access).toBe("open");
    const unknown403 = await verifyUrl("https://random-site.example/acme", "ACME raises full year outlook", "ACME", (async () => new Response("no", { status: 403 })) as unknown as typeof fetch);
    expect(unknown403.ok).toBe(false);
  });

  it("stores the check and shows it on the trade", async () => {
    broker.setPrice("ACME", 50, 49.8);
    await addNews("ACME", "technology", "https://www.marketscreener.com/news/acme-raises-1");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("blocked", { status: 403 })));
    const plan = await buildPlan(db, broker, new Date("2026-12-15T13:00:00Z"));
    expect(plan.chosen).toBe(1);
    const trades = await getTrades(db);
    const t = trades.find((x) => x.ticker === "ACME")!;
    expect(t.linkCheck).not.toBeNull();
    expect(t.linkCheck!.status).toBe(403);
    expect(t.linkCheck!.access).toBe("blocked");
    expect(t.linkCheck!.ok).toBe(true);
    expect(t.reason).toContain("blocks automated checks");
  });
});
