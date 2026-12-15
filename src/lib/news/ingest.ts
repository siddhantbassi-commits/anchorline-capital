import type { Queryable } from "../db/port";
import { audit } from "../store";
import { SOURCES, type RawItem } from "./adapters";
import { contentHash, isJunk, looksLikeInjection, stripInjection } from "./text";

export interface IngestReport {
  perSource: { id: string; fetched: number; added: number; ok: boolean; error?: string }[];
  added: number;
}

const MAX_AGE_MS = 48 * 3600_000;

/** Keeps an item only if it can possibly be traded: it names a ticker, is recent, and is not obvious noise. */
export function keepItem(it: RawItem, now = Date.now()): boolean {
  if (it.tickers.length === 0) return false;
  if (isJunk(it.title)) return false;
  if (!it.publishedAt || Number.isNaN(it.publishedAt.getTime())) return false; // an undated item cannot be shown to be fresh
  if (now - it.publishedAt.getTime() > MAX_AGE_MS) return false;
  if (it.publishedAt.getTime() - now > 10 * 60_000) return false; // dated in the future
  return true;
}

export async function ingestAll(q: Queryable, now = Date.now(), only?: string[]): Promise<IngestReport> {
  const report: IngestReport = { perSource: [], added: 0 };
  for (const s of SOURCES) {
    if (only && !only.includes(s.id)) continue;
    const row = await q.query<{ enabled: boolean }>("select enabled from anchor.sources where id = $1", [s.id]);
    if (row[0] && !row[0].enabled) continue;
    let items: RawItem[] = [];
    try {
      items = await s.fetch();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await q.query("update anchor.sources set last_fetch_at = now(), last_fetch_ok = false, last_error = $2 where id = $1", [s.id, msg.slice(0, 300)]);
      report.perSource.push({ id: s.id, fetched: 0, added: 0, ok: false, error: msg });
      continue;
    }
    let added = 0;
    for (const it of items) {
      try {
        if (!keepItem(it, now)) continue;
        const suspect = looksLikeInjection(`${it.title} ${it.summary}`);
        const summary = suspect ? stripInjection(it.summary).text : it.summary;
        const title = suspect ? stripInjection(it.title).text || it.title : it.title;
        const hash = contentHash(title, it.tickers[0] ?? null);
        const r = await q.query(
          `insert into anchor.news_items (source_id, url, title, summary, published_at, tickers, content_hash, injection_suspect)
           values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning id`,
          [it.sourceId, it.url, title, summary, it.publishedAt?.toISOString() ?? null, it.tickers, hash, suspect],
        );
        if (r.length) added++;
      } catch {
        // One malformed item must never stop the rest of the feed, or the other feeds.
      }
    }
    await q.query("update anchor.sources set last_fetch_at = now(), last_fetch_ok = true, last_error = null, items_total = items_total + $2 where id = $1", [s.id, added]);
    report.perSource.push({ id: s.id, fetched: items.length, added, ok: true });
    report.added += added;
  }
  if (report.added > 0) await audit(q, "ingest", `Ingested ${report.added} new news items`, report.perSource);
  return report;
}
