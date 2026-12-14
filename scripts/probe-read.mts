import fs from "node:fs";
for (const l of fs.readFileSync(".env.local", "utf8").split("\n")) { const i = l.indexOf("="); if (i > 0 && !l.startsWith("#")) { const k = l.slice(0, i); if (k === "GEMINI_API_KEY") process.env[k] = l.slice(i + 1).trim(); } }
const { createMigratedPglite } = await import("../src/lib/db");
const { seed } = await import("../src/lib/store");
const { ingestAll } = await import("../src/lib/news/ingest");
const { readPendingNews } = await import("../src/lib/ai/events");
const db = await createMigratedPglite();
await seed(db);
await ingestAll(db);
const rep = await readPendingNews(db, 20);
console.log(rep);
const ev = await db.query<any>("select e.ticker, e.event_type, e.direction, e.magnitude, e.confidence, e.rules_event_type, e.rules_agree, e.injection_flag, e.quote, n.title from anchor.events e join anchor.news_items n on n.id=e.news_id order by e.id");
for (const e of ev) console.log(`${e.ticker ?? "-"} | ${e.event_type} ${e.direction} mag ${e.magnitude} conf ${Number(e.confidence).toFixed(2)} rules:${e.rules_event_type ?? "-"} agree:${e.rules_agree} | ${String(e.title).slice(0, 80)}`);
const cost = await db.query<any>("select count(*) c, sum(cost_usd) usd, sum(prompt_tokens) p, sum(output_tokens) o, sum(thought_tokens) t, sum((not ok)::int) bad from anchor.llm_calls");
console.log(cost[0]);
await db.close();
