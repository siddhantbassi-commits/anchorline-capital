// Real news, real Gemini, real Alpaca prices, in-memory database, NO orders. Shows what tonight's plan would be.
import fs from "node:fs";

const WANT = ["ALPACA_KEY_ID", "ALPACA_SECRET_KEY", "GEMINI_API_KEY"];
for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const i = line.indexOf("=");
  if (i > 0 && !line.startsWith("#")) {
    const k = line.slice(0, i);
    if (WANT.includes(k)) process.env[k] = line.slice(i + 1).trim().replace(/^"|"$/g, "");
  }
}
const { createMigratedPglite } = await import("../src/lib/db");
const { seed } = await import("../src/lib/store");
const { ingestAll } = await import("../src/lib/news/ingest");
const { readPendingNews } = await import("../src/lib/ai/events");
const { buildPlan } = await import("../src/lib/strategy/plan");
const { AlpacaBroker } = await import("../src/lib/exec/broker");

const db = await createMigratedPglite();
await seed(db);
let t = Date.now();
const ing = await ingestAll(db);
console.log("ingest", ((Date.now() - t) / 1000).toFixed(1) + "s", ing.perSource.map((s) => `${s.id}:${s.ok ? s.added + "/" + s.fetched : "ERR " + s.error}`).join(" | "));

t = Date.now();
const total = { read: 0, events: 0, tradable: 0 };
for (let i = 0; i < 12; i++) {
  const r = await readPendingNews(db, 60);
  total.read += r.read;
  total.events += r.events;
  total.tradable += r.tradable;
  if (r.error) console.log("reader error:", r.error.slice(0, 200));
  if (r.read === 0) break;
}
console.log("read", ((Date.now() - t) / 1000).toFixed(1) + "s", total);
const types = await db.query<{ event_type: string; direction: string; c: number }>("select event_type, direction, count(*)::int c from anchor.events group by 1,2 order by c desc");
console.log("event types:", types.map((x) => `${x.event_type}/${x.direction}:${x.c}`).join(", "));

t = Date.now();
const broker = new AlpacaBroker();
const plan = await buildPlan(db, broker, new Date(), { tradeDate: "2026-12-15", force: true });
console.log("plan", ((Date.now() - t) / 1000).toFixed(1) + "s", plan.summary);
const tr = await db.query<any>("select ticker, qty, planned_notional, score, event_type, news_title, quote, news_url from anchor.trades order by score desc");
for (const x of tr) {
  console.log(`  BUY ${x.ticker} x${x.qty} ~$${Number(x.planned_notional).toFixed(0)} score ${Number(x.score).toFixed(2)} [${x.event_type}] "${String(x.news_title).slice(0, 70)}"`);
  console.log(`      quote: ${String(x.quote).slice(0, 110)}`);
  console.log(`      ${x.news_url}`);
}
const p = (await db.query<any>("select skipped, candidates from anchor.plans"))[0];
const why: Record<string, number> = {};
for (const s of p.skipped as any[]) {
  const k = String(s.why).replace(/[0-9.$%]+/g, "#").slice(0, 70);
  why[k] = (why[k] ?? 0) + 1;
}
console.log("skip reasons:", Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 8));
console.log("candidates:", (p.candidates as any[]).length, "top:", (p.candidates as any[]).slice(0, 8).map((c) => `${c.ticker} ${c.score}`).join(", "));
const { gatherReport, renderReport } = await import("../src/lib/mail/report");
const data = await gatherReport(db, broker, new Date(), "2026-12-15");
const mail = renderReport(data, new Date(), "https://anchorline-capital-theta.vercel.app");
console.log("\n===== REPORT PREVIEW (not sent) =====\nSubject: " + mail.subject + "\n" + mail.text + "\n=====");
console.log("model calls:", (await db.query<any>("select count(*)::int c, sum(cost_usd) usd, sum((not ok)::int) bad from anchor.llm_calls"))[0]);
await db.close();
