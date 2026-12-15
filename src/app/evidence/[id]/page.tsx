import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { EVENT_LABEL } from "@/lib/strategy/plan";
import { fmtIst, fmtNy } from "@/lib/time";
import { getData } from "../../_lib/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Evidence for a trade", robots: { index: false } };

export default async function EvidencePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const db = await getData();
  const r = (await db.query(
    `select t.id, t.ticker, t.company, t.status, t.event_type, t.score, t.quote, t.news_url, t.news_title, t.reason, t.created_at,
            n.summary, n.published_at, n.url_status, n.url_verified, n.url_verified_at, n.verify_note, s.name as source_name
     from anchor.trades t left join anchor.news_items n on n.id = t.news_id left join anchor.sources s on s.id = t.source_id where t.id = $1`, [Number(id)]))[0] as Record<string, unknown> | undefined;
  if (!r) notFound();
  const status = r.url_status == null ? null : Number(r.url_status);
  const blocked = status != null && [401, 403, 429, 999].includes(status);
  const when = r.published_at ? new Date(String(r.published_at)) : null;
  const checked = r.url_verified_at ? new Date(String(r.url_verified_at)) : null;
  const summary = r.summary ? String(r.summary).replace(/\s+/g, " ").slice(0, 400) : null;
  return (
    <div className="wrap page narrow">
      <p className="eyebrow">Evidence for trade {String(r.id)}</p>
      <h1>{String(r.ticker)}{r.company ? `: ${String(r.company)}` : ""}</h1>
      <p className="lede">This page keeps, on this site, what the trade was based on, so it can be checked even if the publisher&rsquo;s page cannot be opened by a tool or sits behind a login. It is a short record, not a copy of the article.</p>
      <dl className="facts evidence">
        <div><dt>Kind of news</dt><dd>{EVENT_LABEL[String(r.event_type)] ?? String(r.event_type ?? "n/a")}</dd></div>
        <div><dt>Headline</dt><dd>{String(r.news_title ?? "n/a")}</dd></div>
        <div><dt>Sentence the trade rests on</dt><dd><blockquote className="detail__quote">&ldquo;{String(r.quote ?? "n/a")}&rdquo;</blockquote></dd></div>
        {summary && <div><dt>Summary supplied by the news feed</dt><dd>{summary}{String(r.summary).length > 400 ? "…" : ""}</dd></div>}
        <div><dt>Reported by</dt><dd>{String(r.source_name ?? "n/a")}{when ? `, ${fmtNy(when)} (${fmtIst(when)})` : ""}</dd></div>
        <div><dt>Original article</dt><dd>{r.news_url ? <a className="btn btn--ghost" href={String(r.news_url)} target="_blank" rel="noopener noreferrer">Open the original article <ExternalLink size={14} aria-hidden="true" /></a> : "No link recorded"}</dd></div>
        <div><dt>Link check{checked ? `, ${fmtNy(checked)}` : ""}</dt><dd>{status != null ? `HTTP ${status}. ` : ""}{blocked ? "The publisher refuses automated checks; in a browser the page opens, but the full article may need a free login. " : ""}{String(r.verify_note ?? "")}</dd></div>
        <div><dt>Score</dt><dd className="num">{r.score != null ? Number(r.score).toFixed(2) : "n/a"}</dd></div>
      </dl>
      <h2 className="h3">The written reason</h2>
      <p className="detail__reason">{String(r.reason ?? "")}</p>
      <p className="btnrow"><Link className="btn" href="/karthik#trades">Back to the trades</Link></p>
    </div>
  );
}
