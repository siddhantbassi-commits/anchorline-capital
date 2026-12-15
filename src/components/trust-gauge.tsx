import type { CSSProperties } from "react";
import type { SourceView, TrustMove } from "@/lib/views";
import { fmtDateTime } from "./format";

const pct = (v: number): string => `${Math.round(v * 100)}%`;

/** One source: a trust bar with a hollow marker for where it started and a solid one for where it is now. The fill glides from the starting value to the current one (and again whenever trust moves). */
export function TrustGauge({ s }: { s: SourceView }) {
  const moved = Math.round((s.trust - s.priorTrust) * 100);
  const vars = { "--prior": `${s.priorTrust * 100}%`, "--now": `${s.trust * 100}%` } as CSSProperties;
  return (
    <article className="card source">
      <header className="source__head">
        <div>
          <h3 className="source__name">{s.name}</h3>
          <p className="source__kind">{s.kind.replace(/-/g, " ")}</p>
        </div>
        <span className={`badge ${s.lastFetchOk === false ? "badge--loss" : s.lastFetchOk ? "badge--gain" : "badge--mute"}`}>
          {s.lastFetchOk === false ? "Last fetch failed" : s.lastFetchOk ? "Feed healthy" : "Not fetched yet"}
        </span>
      </header>
      <div className="gauge" role="img" aria-label={`Trust ${pct(s.trust)}, started at ${pct(s.priorTrust)}`} style={vars}>
        <div className="gauge__track">
          <div className="gauge__fill" />
          <span className="gauge__prior" title={`Started at ${pct(s.priorTrust)}`} />
          <span className="gauge__now" />
        </div>
        <div className="gauge__legend">
          <span>Before <strong className="num">{pct(s.priorTrust)}</strong></span>
          <span className={moved > 0 ? "tone-gain" : moved < 0 ? "tone-loss" : ""}>{moved === 0 ? "unchanged" : `${moved > 0 ? "▲ +" : "▼ −"}${Math.abs(moved)} pts`}</span>
          <span>Now <strong className="num">{pct(s.trust)}</strong></span>
        </div>
      </div>
      <dl className="source__facts">
        <div><dt>Items read</dt><dd className="num">{s.itemsTotal}</dd></div>
        <div><dt>Closed trades</dt><dd className="num">{s.tradesClosed}</dd></div>
        <div><dt>Wins / losses</dt><dd className="num">{s.wins} / {s.losses}</dd></div>
      </dl>
      {s.lastError && <p className="source__err">{s.lastError}</p>}
      <p className="source__fetch">Last fetched {s.lastFetchAt ? fmtDateTime(s.lastFetchAt) : "never"}{!s.enabled && " · disabled"}</p>
    </article>
  );
}

export function TrustMoves({ moves }: { moves: TrustMove[] }) {
  if (moves.length === 0) return <div className="empty"><p className="empty__title">No trust changes yet</p><p>Each source starts from its own prior trust level. After each completed trade, the source behind it earns or loses trust, and the system learns to lean on the reliable ones.</p></div>;
  return (
    <ol className="moves">
      {moves.map((m, i) => {
        const d = Math.round((m.trustAfter - m.trustBefore) * 100);
        return (
          <li key={`${m.ts}-${i}`} className="moves__row">
            <span className={`moves__chip moves__chip--${m.outcome}`}>{m.outcome}</span>
            <span className="moves__what"><strong>{m.sourceName}</strong>{m.ticker ? <> after {m.ticker}</> : null}{m.returnPct != null && <span className="muted num"> ({m.returnPct >= 0 ? "+" : "−"}{Math.abs(m.returnPct).toFixed(2)}%)</span>}</span>
            <span className="moves__trust num">{pct(m.trustBefore)} <span aria-hidden="true">&rarr;</span><span className="sr-only"> to </span> {pct(m.trustAfter)} <span className={d > 0 ? "tone-gain" : d < 0 ? "tone-loss" : "muted"}>({d > 0 ? "+" : d < 0 ? "−" : ""}{Math.abs(d)})</span></span>
            <time className="moves__time muted">{fmtDateTime(m.ts)}</time>
          </li>
        );
      })}
    </ol>
  );
}
