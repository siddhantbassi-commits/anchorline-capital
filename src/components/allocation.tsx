"use client";

import type { CSSProperties } from "react";
import type { LiveState } from "@/lib/views";
import { fmtUsd } from "./format";
import { useLiveOr } from "./providers";

const SLICES = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)"];

/** Where the money sits: a donut of the open positions and cash, plus each position's weight against the single-stock cap. */
export function AllocationCard({ initial, capPct }: { initial: LiveState; capPct: number }) {
  const l = useLiveOr(initial) as LiveState;
  const eq = l.equity > 0 ? l.equity : 1;
  const cashPct = Math.max(0, (l.cash / eq) * 100);
  const items = l.positions.map((p, i) => ({ key: p.ticker, label: p.ticker, sub: p.company, pct: p.weightPct, value: p.value, color: SLICES[i % SLICES.length] }));
  const scaleMax = Math.max(capPct * 1.6, ...items.map((i) => i.pct * 1.15), 1);

  const r = 52, c = 2 * Math.PI * r;
  const all = [...items.map((i) => ({ pct: i.pct, color: i.color, key: i.key })), { pct: cashPct, color: "var(--t4)", key: "cash" }];
  const sum = all.reduce((a, b) => a + b.pct, 0) || 1;
  let acc = 0;
  const arcs = all.map((a) => {
    const frac = a.pct / sum;
    const out = { ...a, len: frac * c, off: -acc * c };
    acc += frac;
    return out;
  });

  const summary = items.length
    ? `Portfolio allocation: ${items.map((i) => `${i.label} ${i.pct.toFixed(1)}%`).join(", ")}, cash ${cashPct.toFixed(1)}%. The cap on any single stock is ${capPct}%.`
    : `Portfolio allocation: all cash (${fmtUsd(l.cash, 0)}). The cap on any single stock is ${capPct}%.`;

  return (
    <div className="alloc">
      <div className="alloc__donut" role="img" aria-label={summary}>
        <svg viewBox="0 0 140 140" width="150" height="150" aria-hidden="true">
          <circle cx="70" cy="70" r={r} fill="none" className="alloc__ring" strokeWidth="16" />
          {arcs.map((a) => (
            <circle key={a.key} cx="70" cy="70" r={r} fill="none" stroke={a.color} strokeWidth="16" strokeDasharray={`${Math.max(0, a.len - 1.5)} ${c}`} strokeDashoffset={a.off} transform="rotate(-90 70 70)" className="alloc__arc" style={{ "--c": c } as CSSProperties} />
          ))}
        </svg>
        <div className="alloc__center"><strong className="num">{items.length}</strong><span>{items.length === 1 ? "position" : "positions"}</span></div>
      </div>
      <div className="alloc__list">
        {items.length === 0 ? (
          <p className="muted small">Everything is in cash: {fmtUsd(l.cash, 0)}. A position opens only when news clears the bar, and quiet days are allowed.</p>
        ) : (
          <ul className="alloc__rows">
            {items.map((i) => (
              <li key={i.key} style={{ "--capx": `${(capPct / scaleMax) * 100}%` } as CSSProperties}>
                <span className="alloc__sw" style={{ background: i.color }} aria-hidden="true" />
                <b className="tkr">{i.label}</b>
                <span className="num alloc__pct">{i.pct.toFixed(1)}%</span>
                {i.pct > capPct && <span className="badge badge--warn">Over the cap</span>}
                <span className="alloc__track" aria-hidden="true"><span className="alloc__fill" style={{ width: `${Math.min(100, (i.pct / scaleMax) * 100)}%`, background: i.color }} /><i className="alloc__cap" /></span>
              </li>
            ))}
          </ul>
        )}
        <p className="alloc__foot"><span className="alloc__capkey" aria-hidden="true" /> {capPct}% is the most any one stock may be. Cash is {cashPct.toFixed(1)}% of the portfolio.</p>
      </div>
    </div>
  );
}
