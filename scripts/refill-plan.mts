// Runs one append pass of today's plan against the real data and database (the same pass the tick runs at 10:30 NY), so slots
// freed by withdrawn trades are refilled from the ranked list before the open. Needs the user's approval; places no orders.
import fs from "node:fs";
const WANT = ["DATABASE_URL", "ALPACA_KEY_ID", "ALPACA_SECRET_KEY", "GEMINI_API_KEY"];
for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const i = line.indexOf("=");
  if (i > 0 && !line.startsWith("#") && WANT.includes(line.slice(0, i))) process.env[line.slice(0, i)] = line.slice(i + 1).trim().replace(/^"|"$/g, "");
}
const { createPgDb } = await import("../src/lib/db/pg");
const { getBroker } = await import("../src/lib/exec/broker");
const { buildPlan } = await import("../src/lib/strategy/plan");
const db = await createPgDb(process.env.DATABASE_URL!, { max: 1 });
const date = process.argv[2] ?? "2026-12-15";
const r = await buildPlan(db, getBroker(), new Date(), { tradeDate: date, append: true });
console.log(JSON.stringify(r, null, 1).slice(0, 1500));
const t = await db.query<any>("select id, ticker, status, qty, score, event_type, left(news_title,100) title from anchor.trades order by id");
for (const x of t) console.log(x.id, x.ticker, x.status, x.qty, x.score, x.event_type, "|", x.title);
await db.close();
