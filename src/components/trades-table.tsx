"use client";

import { ChevronDown, ExternalLink } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { TradeView } from "@/lib/views";
import { exitLabel, exitShort, fmtDate, fmtDateTime, fmtSignedPct, fmtSignedUsd, fmtUsd, STATUS_LABEL, tone } from "./format";

export interface TradeRow {
  kind: "trade";
  trade: TradeView;
  eventLabel: string | null;
  trustAtTime: number | null;
  trustNow: number | null;
}
export interface SkippedRow {
  kind: "skipped";
  key: string;
  date: string;
  ticker: string;
  title: string;
  score: number;
  why: string;
}
export type AnyRow = TradeRow | SkippedRow;

type Filter = "all" | "open" | "closed" | "withdrawn" | "considered";
const OPEN = new Set(["open", "closing", "submitted"]);
const NOT_TAKEN = new Set(["cancelled", "failed", "planned"]);
const pct = (v: number): string => `${Math.round(v * 100)}%`;

const inFilter = (r: AnyRow, f: Filter): boolean => {
  if (f === "all") return r.kind === "trade";
  if (r.kind === "skipped") return f === "considered";
  if (f === "open") return OPEN.has(r.trade.status);
  if (f === "closed") return r.trade.status === "closed";
  if (f === "withdrawn") return NOT_TAKEN.has(r.trade.status);
  return false;
};

export function TradesTable({ rows, hasEverTraded }: { rows: AnyRow[]; hasEverTraded: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const uid = useId();
  const counts = useMemo(() => ({ all: rows.filter((r) => inFilter(r, "all")).length, open: rows.filter((r) => inFilter(r, "open")).length, closed: rows.filter((r) => inFilter(r, "closed")).length, withdrawn: rows.filter((r) => inFilter(r, "withdrawn")).length, considered: rows.filter((r) => inFilter(r, "considered")).length }), [rows]);
  const shown = rows.filter((r) => inFilter(r, filter));
  const tabs: { id: Filter; label: string }[] = [{ id: "all", label: "All" }, { id: "open", label: "Open" }, { id: "closed", label: "Closed" }, { id: "withdrawn", label: "Withdrawn trades" }, { id: "considered", label: "Ideas passed over" }];
  const key = (r: AnyRow) => (r.kind === "trade" ? `t${r.trade.id}` : r.key);

  return (
    <div>
      <div className="filters" role="group" aria-label="Filter trades">
        {tabs.map((t) => (
          <button key={t.id} type="button" className={`filter ${filter === t.id ? "is-on" : ""}`} aria-pressed={filter === t.id} onClick={() => { setFilter(t.id); setOpenKey(null); }}>
            {t.label} <span className="filter__n num">{counts[t.id]}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="empty">
          <p className="empty__title">{!hasEverTraded && filter !== "considered" && filter !== "withdrawn" ? "The system has not traded yet" : `No ${filter === "considered" ? "ideas that were passed over" : filter === "all" ? "trades" : `${filter} trades`} to show`}</p>
          <p>{!hasEverTraded && filter !== "considered" && filter !== "withdrawn" ? "First orders are placed at the US open (9:30 AM New York). Every trade will appear here with its written reason and the news behind it." : filter === "considered" ? "Ideas the system read but did not act on, and the reason for each, appear here." : "Try another filter."}</p>
        </div>
      ) : (
        <table className="tbl trades">
          <caption className="sr-only">Trades with their status, entry, exit and result. Select a row to read the full reason.</caption>
          <thead>
            <tr><th scope="col">Stock</th><th scope="col">Status</th><th scope="col">Bought</th><th scope="col">Sold</th><th scope="col" className="r">Result</th><th scope="col">Source</th></tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const k = key(r);
              const isOpen = openKey === k;
              const panelId = `${uid}-${k}`;
              if (r.kind === "skipped") {
                return (
                  <RowShell key={k} k={k} isOpen={isOpen} panelId={panelId} onToggle={() => setOpenKey(isOpen ? null : k)}
                    cells={<>
                      <td data-label="Stock"><Toggle isOpen={isOpen} panelId={panelId} onClick={() => setOpenKey(isOpen ? null : k)}><b className="tkr">{r.ticker}</b><small>Idea on {fmtDate(r.date)}</small></Toggle></td>
                      <td data-label="Status"><div className="cell"><span className="badge badge--mute">Passed over</span></div></td>
                      <td data-label="Bought" className="muted"><div className="cell">Not bought</div></td>
                      <td data-label="Sold" className="muted"><div className="cell">n/a</div></td>
                      <td data-label="Result" className="r muted"><div className="cell">n/a</div></td>
                      <td data-label="Source" className="muted"><div className="cell">Score <span className="num">{r.score.toFixed(2)}</span></div></td>
                    </>}
                    detail={<div className="detail__grid"><section><h4>Why it was passed over</h4><p className="detail__reason">{r.why}</p></section><section><h4>The headline</h4><p>{r.title}</p><p className="muted">Score <span className="num">{r.score.toFixed(2)}</span></p></section></div>}
                  />
                );
              }
              const t = r.trade;
              const open = OPEN.has(t.status);
              const closed = t.status === "closed";
              const tn = tone(t.pnl);
              return (
                <RowShell key={k} k={k} isOpen={isOpen} panelId={panelId} onToggle={() => setOpenKey(isOpen ? null : k)}
                  cells={<>
                    <td data-label="Stock"><Toggle isOpen={isOpen} panelId={panelId} onClick={() => setOpenKey(isOpen ? null : k)}><b className="tkr">{t.ticker}</b><small>{t.company ?? ""}</small></Toggle></td>
                    <td data-label="Status"><div className="cell"><span className={`badge ${closed ? (tn === "gain" ? "badge--gain" : tn === "loss" ? "badge--loss" : "badge--mute") : open ? "badge--brass" : "badge--mute"}`}>{STATUS_LABEL[t.status] ?? t.status}</span></div></td>
                    <td data-label="Bought"><div className="cell">{t.entryAt ? <><span>{fmtDate(t.entryAt)}</span><small className="num">{t.qty} &times; {t.entryPrice != null ? fmtUsd(t.entryPrice) : "n/a"}</small></> : <span className="muted">Not bought</span>}</div></td>
                    <td data-label="Sold"><div className="cell">{closed && t.exitAt ? <><span>{fmtDate(t.exitAt)}</span><small className="num">{t.exitPrice != null ? fmtUsd(t.exitPrice) : ""} &middot; {exitShort(t.exitReason)}</small></> : open ? <><span className="muted">Holding</span><small>Sell by {t.exitBy ? fmtDate(t.exitBy) : "n/a"}</small></> : <span className="muted">n/a</span>}</div></td>
                    <td data-label="Result" className="r"><div className="cell">{closed && t.pnl != null ? <><span className={`num tone-${tn}`}>{fmtSignedUsd(t.pnl)}</span><small className={`num tone-${tn}`}>{t.returnPct != null ? fmtSignedPct(t.returnPct) : ""}</small></> : <span className="muted">{open ? "In progress" : "n/a"}</span>}</div></td>
                    <td data-label="Source"><div className="cell"><span>{t.sourceName ?? "n/a"}</span><small className="num">Score {t.score != null ? t.score.toFixed(2) : "n/a"}</small>{t.newsUrl && <a className="newslink" href={t.newsUrl} target="_blank" rel="noopener noreferrer" aria-label={`News article behind the ${t.ticker} trade (opens in a new tab)`}>News article <ExternalLink size={12} aria-hidden="true" /></a>}</div></td>
                  </>}
                  detail={<TradeDetail r={r} />}
                />
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Toggle({ isOpen, panelId, onClick, children }: { isOpen: boolean; panelId: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="rowbtn" aria-expanded={isOpen} aria-controls={panelId} onClick={onClick}>
      <ChevronDown size={16} aria-hidden="true" className="rowbtn__chev" />
      <span className="rowbtn__txt">{children}</span>
    </button>
  );
}

function RowShell({ isOpen, panelId, cells, detail }: { k: string; isOpen: boolean; panelId: string; onToggle: () => void; cells: React.ReactNode; detail: React.ReactNode }) {
  // The details are always in the page (so they can be read, searched and indexed); the row only collapses them visually.
  return (
    <>
      <tr className={`trow ${isOpen ? "is-open" : ""}`}>{cells}</tr>
      <tr className="tdetail">
        <td colSpan={6}>
          <div id={panelId} role="region" aria-label="Trade details" className={`dwrap ${isOpen ? "is-open" : ""}`}>
            <div className="detail"><div className="detail__in">{detail}</div></div>
          </div>
        </td>
      </tr>
    </>
  );
}

function TradeDetail({ r }: { r: TradeRow }) {
  const t = r.trade;
  const taken = t.entryAt != null;
  return (
    <div className="detail__grid">
      <section>
        <h4>{taken ? "Why we bought" : "Why it was proposed"}</h4>
        <p className="detail__reason">{t.reason}</p>
        {t.note && <p className="detail__note"><b>{taken ? "Note" : "Why it did not happen"}:</b> {t.note}</p>}
        {t.quote && (
          <>
            <h4>What the article said</h4>
            <blockquote className="detail__quote">&ldquo;{t.quote}&rdquo;</blockquote>
          </>
        )}
        {t.newsUrl ? (
          <p className="detail__link">
            {t.newsTitle && t.newsTitle !== t.quote && <span className="detail__headline">{t.newsTitle}</span>}
            <a className="btn btn--ghost" href={t.newsUrl} target="_blank" rel="noopener noreferrer">Open the news article <ExternalLink size={14} aria-hidden="true" /></a>
          </p>
        ) : (
          <p className="muted">No article link was recorded for this trade.</p>
        )}
        <p className="muted small">The headline, the sentence and the link check are also kept on this site: <a href={`/evidence/${t.id}`}>evidence page for this trade</a>.</p>
        {t.linkCheck && (
          <p className={`linkcheck linkcheck--${t.linkCheck.ok ? (t.linkCheck.access === "blocked" ? "blocked" : "ok") : "bad"}`}>
            <b>Link check{t.linkCheck.at ? `, ${fmtDateTime(t.linkCheck.at)}` : ""}:</b>{" "}
            {t.linkCheck.status != null ? `HTTP ${t.linkCheck.status}. ` : ""}
            {t.linkCheck.access === "blocked" ? "The publisher refuses automated checks. In a browser the page opens, but the full article may need a free login. " : ""}
            {t.linkCheck.note ?? ""}
          </p>
        )}
      </section>
      <section>
        <h4>The facts</h4>
        <dl className="facts">
          <div><dt>Source</dt><dd>{t.sourceName ?? "n/a"}</dd></div>
          <div><dt>Source trust</dt><dd className="num">{r.trustAtTime != null ? <>{pct(r.trustAtTime)} at the time{r.trustNow != null && Math.round(r.trustNow * 100) !== Math.round(r.trustAtTime * 100) ? `, ${pct(r.trustNow)} now` : ""}</> : "n/a"}</dd></div>
          <div><dt>Score</dt><dd className="num">{t.score != null ? t.score.toFixed(2) : "n/a"}</dd></div>
          <div><dt>Kind of news</dt><dd>{r.eventLabel ?? t.eventType ?? "n/a"}</dd></div>
          {taken && <div><dt>Entry</dt><dd className="num">{fmtDateTime(t.entryAt)} at {t.entryPrice != null ? fmtUsd(t.entryPrice) : "n/a"} &times; {t.qty}</dd></div>}
          {t.status === "closed" && <div><dt>Exit</dt><dd><span className="num">{fmtDateTime(t.exitAt)} at {t.exitPrice != null ? fmtUsd(t.exitPrice) : "n/a"}</span><br />{exitLabel(t.exitReason)}</dd></div>}
          {taken && t.status !== "closed" && t.exitBy && <div><dt>Must be sold by</dt><dd>{fmtDate(t.exitBy)}</dd></div>}
          {t.status === "closed" && t.pnl != null && <div><dt>Result</dt><dd className={`num tone-${tone(t.pnl)}`}>{fmtSignedUsd(t.pnl)}{t.returnPct != null ? ` (${fmtSignedPct(t.returnPct)})` : ""}</dd></div>}
          {t.entryOrderId && <div><dt>Alpaca buy order</dt><dd><code className="oid">{t.entryOrderId}</code></dd></div>}
          {t.protectiveOrderId && <div><dt>Alpaca stop order</dt><dd><code className="oid">{t.protectiveOrderId}</code></dd></div>}
          {t.exitOrderId && <div><dt>Alpaca sell order</dt><dd><code className="oid">{t.exitOrderId}</code></dd></div>}
          {t.conditionsVersion != null && <div><dt>Rules in force</dt><dd>Conditions version {t.conditionsVersion}</dd></div>}
        </dl>
      </section>
    </div>
  );
}
