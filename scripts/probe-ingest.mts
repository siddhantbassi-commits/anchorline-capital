import { createMigratedPglite } from "../src/lib/db";
import { seed } from "../src/lib/store";
import { ingestAll } from "../src/lib/news/ingest";
import { verifyUrl } from "../src/lib/news/verify";

const db = await createMigratedPglite();
await seed(db);
const rep = await ingestAll(db);
console.log(JSON.stringify(rep, null, 1));
const rows = await db.query<{ source_id: string; title: string; tickers: string[]; url: string; published_at: Date }>("select source_id, title, tickers, url, published_at from anchor.news_items order by published_at desc nulls last limit 400");
console.log("total stored", rows.length);
const by: Record<string, number> = {};
for (const r of rows) by[r.source_id] = (by[r.source_id] ?? 0) + 1;
console.log(by);
for (const r of rows.slice(0, 8)) console.log("-", r.source_id, r.tickers.join(","), "|", r.title.slice(0, 90));
const pick = rows.filter((r) => r.source_id !== "federal_reserve").slice(0, 4);
for (const r of pick) console.log(JSON.stringify(await verifyUrl(r.url, r.title, r.tickers[0] ?? null)), r.url.slice(0, 70));
await db.close();
