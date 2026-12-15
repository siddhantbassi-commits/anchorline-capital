"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { LiveState, PositionView } from "@/lib/views";
import { fmtDate, fmtSignedPct, fmtSignedUsd, fmtUsd, tone } from "./format";
import { useLiveOr } from "./providers";

/** Ring showing how many of the allowed trading days are left before the position must be sold. */
export function ExitRing({ daysLeft, maxDays }: { daysLeft: number | null; maxDays: number }) {
  const r = 26, c = 2 * Math.PI * r;
  const frac = daysLeft == null ? 0 : Math.min(1, Math.max(0, daysLeft / Math.max(1, maxDays)));
  const urgent = daysLeft != null && daysLeft <= 0;
  const warn = daysLeft === 1;
  const color = daysLeft == null ? "var(--mute2)" : urgent ? "var(--loss)" : warn ? "var(--amber)" : "var(--brass)";
  return (
    <div className="ring" role="img" aria-label={daysLeft == null ? "Exit date not recorded" : urgent ? "Must be sold today" : `${daysLeft} trading day${daysLeft === 1 ? "" : "s"} left before this must be sold`}>
      <div className="ring__dial">
        <svg width="68" height="68" viewBox="0 0 68 68" aria-hidden="true">
          <circle cx="34" cy="34" r={r} fill="none" className="ring__track" strokeWidth="5" />
          <circle cx="34" cy="34" r={r} fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" transform="rotate(-90 34 34)" strokeDasharray={c} className="ring__arc" style={{ "--c": c, "--to": c * (1 - frac) } as CSSProperties} />
        </svg>
        <strong className="num" aria-hidden="true">{daysLeft == null ? "\u2013" : daysLeft}</strong>
      </div>
      <span className="ring__cap" aria-hidden="true">{daysLeft === 0 ? "sell today" : daysLeft === 1 ? "day left" : "days left"}</span>
    </div>
  );
}

function PositionCard({ p, maxDays }: { p: PositionView; maxDays: number }) {
  const prev = useRef(p.price);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  useEffect(() => {
    if (p.price === prev.current) return;
    setFlash(p.price > prev.current ? "up" : "down");
    prev.current = p.price;
    const t = window.setTimeout(() => setFlash(null), 1100);
    return () => window.clearTimeout(t);
  }, [p.price]);
  const t = tone(p.unrealizedPl, 0.005);
  const range = p.stopPrice != null && p.targetPrice != null && p.targetPrice > p.stopPrice ? { lo: p.stopPrice, hi: p.targetPrice } : null;
  const pos = range ? Math.min(100, Math.max(0, ((p.price - range.lo) / (range.hi - range.lo)) * 100)) : null;
  return (
    <article className="card position">
      <header className="position__head">
        <div>
          <h3 className="position__tkr">{p.ticker}</h3>
          <p className="position__co">{p.company ?? "Company name not recorded"}</p>
        </div>
        <ExitRing daysLeft={p.tradingDaysLeft} maxDays={maxDays} />
      </header>
      <p className={`position__px num ${flash ? `flash-${flash}` : ""}`}>{fmtUsd(p.price)}</p>
      <p className={`position__pl num tone-${t}`}>{fmtSignedUsd(p.unrealizedPl)} <span>({fmtSignedPct(p.unrealizedPct)})</span></p>
      {range && pos != null && (
        <div className="range" role="img" aria-label={`Price ${fmtUsd(p.price)} between the stop at ${fmtUsd(range.lo)} and the target at ${fmtUsd(range.hi)}`}>
          <div className="range__bar"><span className="range__dot" style={{ left: `${pos}%` }} /></div>
          <div className="range__ends"><span>Stop {fmtUsd(range.lo)}</span><span>Target {fmtUsd(range.hi)}</span></div>
        </div>
      )}
      {p.tradingDaysLeft != null && (
        <div className="hold-days" role="img" aria-label={`${p.tradingDaysLeft} of ${maxDays} trading days left. Bought ${p.entryDate ? fmtDate(p.entryDate) : "n/a"}, must be sold by ${p.exitBy ? fmtDate(p.exitBy) : "n/a"}.`}>
          <div className="hold-days__bar">
            {Array.from({ length: Math.max(1, maxDays) }, (_, i) => <span key={i} className={i < Math.max(1, maxDays) - Math.min(maxDays, Math.max(0, p.tradingDaysLeft ?? 0)) ? "is-used" : "is-left"} />)}
          </div>
          <div className="hold-days__ends"><span>{p.entryDate ? fmtDate(p.entryDate) : "Bought"}</span><span>Sell by {p.exitBy ? fmtDate(p.exitBy) : "n/a"}</span></div>
        </div>
      )}
      <dl className="position__facts">
        <div><dt>Shares</dt><dd className="num">{p.qty}</dd></div>
        <div><dt>Value</dt><dd className="num">{fmtUsd(p.value, 0)}</dd></div>
        <div><dt>Weight</dt><dd className="num">{p.weightPct.toFixed(1)}%</dd></div>
        <div><dt>Bought</dt><dd>{p.entryDate ? fmtDate(p.entryDate) : "n/a"}</dd></div>
        <div><dt>Sell by</dt><dd>{p.exitBy ? fmtDate(p.exitBy) : "n/a"}</dd></div>
      </dl>
    </article>
  );
}

export function PositionsGrid({ initial, maxDays, hasTraded }: { initial: LiveState; maxDays: number; hasTraded: boolean }) {
  const l = useLiveOr(initial) as LiveState;
  if (l.positions.length === 0) {
    return (
      <div className="empty">
        <p className="empty__title">{hasTraded ? "No open positions right now" : "The system has not traded yet"}</p>
        <p>{hasTraded ? "Everything is in cash. A new position opens only when a headline clears the bar at the next US session." : "First orders are placed at the US open (9:30 AM New York). Open positions will appear here with a countdown to their exit."}</p>
      </div>
    );
  }
  return <div className="grid grid--3">{l.positions.map((p) => <PositionCard key={p.ticker} p={p} maxDays={maxDays} />)}</div>;
}
