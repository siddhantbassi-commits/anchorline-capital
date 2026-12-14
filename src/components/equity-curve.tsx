"use client";

import { motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CurvePoint } from "@/lib/views";
import { fmtDate, fmtDateTime, fmtSignedPct, fmtSignedUsd, fmtUsd } from "./format";

const NY = "America/New_York";
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: NY, year: "numeric", month: "2-digit", day: "2-digit" });

function niceStep(x: number): number {
  if (!(x > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(x));
  const f = x / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
}

interface Props {
  points: CurvePoint[];
  /** The line every reading is measured against (the starting capital, or the family's share of it). */
  baseline: number;
  baselineLabel?: string;
  height?: number;
  /** Short subject for the accessible summary, for example "Portfolio value". */
  subject?: string;
}

/** Hand-written SVG equity curve: gradient area, drawn-in line, dashed baseline, hover / touch / keyboard crosshair. */
export function EquityCurve({ points, baseline, baselineLabel = "Start", height = 300, subject = "Portfolio value" }: Props) {
  const reduce = useReducedMotion();
  const gid = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    setW(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);

  const n = points.length;
  const compact = w > 0 && w < 520;
  const m = { l: compact ? 52 : 64, r: compact ? 10 : 16, t: 16, b: 28 };
  const iw = Math.max(10, w - m.l - m.r);
  const ih = height - m.t - m.b;

  const geo = useMemo(() => {
    if (n < 2) return null;
    const vals = points.map((p) => p.equity);
    let lo = Math.min(baseline, ...vals), hi = Math.max(baseline, ...vals);
    const pad = Math.max((hi - lo) * 0.18, baseline * 0.0008);
    lo -= pad; hi += pad;
    const step = niceStep((hi - lo) / 4);
    const t0 = Math.ceil(lo / step) * step;
    const ticks: number[] = [];
    for (let v = t0; v <= hi; v += step) ticks.push(Math.round(v * 100) / 100);
    const x = (i: number) => m.l + (i / (n - 1)) * iw;
    const y = (v: number) => m.t + (1 - (v - lo) / (hi - lo)) * ih;
    const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.equity).toFixed(1)}`).join(" ");
    const area = `${line} L${x(n - 1).toFixed(1)} ${(m.t + ih).toFixed(1)} L${x(0).toFixed(1)} ${(m.t + ih).toFixed(1)} Z`;
    // one label per trading day, thinned so labels never touch
    const firsts: number[] = [];
    let last = "";
    points.forEach((p, i) => {
      const k = dayKey.format(new Date(p.ts));
      if (k !== last) { firsts.push(i); last = k; }
    });
    const labels: number[] = [];
    let lastX = -1e9;
    for (const i of firsts) if (x(i) - lastX >= 64) { labels.push(i); lastX = x(i); }
    return { x, y, line, area, ticks, labels, firsts };
  }, [points, baseline, n, iw, ih, m.l, m.t]);

  const first = points[0], lastPt = points[n - 1];
  const up = !lastPt || lastPt.equity >= baseline;
  const color = up ? "var(--gain)" : "var(--loss)";
  const summary = lastPt
    ? `${subject}: started at ${fmtUsd(baseline, 0)}, latest reading ${fmtUsd(lastPt.equity)} (${fmtSignedPct(((lastPt.equity - baseline) / baseline) * 100)} versus start), from ${n} readings between ${fmtDate(first.ts)} and ${fmtDate(lastPt.ts)}.`
    : `${subject}: no readings yet.`;

  const pick = useCallback(
    (clientX: number) => {
      if (!geo || !box.current) return;
      const rect = box.current.getBoundingClientRect();
      const i = Math.round(((clientX - rect.left - m.l) / iw) * (n - 1));
      setActive(Math.max(0, Math.min(n - 1, i)));
    },
    [geo, iw, m.l, n],
  );

  const onKey = (e: React.KeyboardEvent) => {
    if (!geo) return;
    const cur = active ?? n - 1;
    if (e.key === "ArrowLeft") { e.preventDefault(); setActive(Math.max(0, cur - (e.shiftKey ? 10 : 1))); }
    else if (e.key === "ArrowRight") { e.preventDefault(); setActive(Math.min(n - 1, cur + (e.shiftKey ? 10 : 1))); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(n - 1); }
    else if (e.key === "Escape") setActive(null);
  };

  const ap = active != null ? points[active] : null;
  const tipLeft = ap && geo ? Math.min(Math.max(geo.x(active as number), 90), Math.max(90, w - 90)) : 0;

  return (
    <div className="curve" ref={box} style={{ height }}>
      <p className="sr-only">{summary}</p>
      {n < 2 ? (
        <div className="curve__empty" style={{ height }}>
          <svg width="100%" height="100%" aria-hidden="true">
            <line x1="0" x2="100%" y1="50%" y2="50%" stroke="var(--brass)" strokeOpacity="0.5" strokeDasharray="4 6" />
          </svg>
          <p><strong>{fmtUsd(baseline, 0)}</strong> is where the pilot starts.<br />The curve appears with the first reading, taken once the market opens.</p>
        </div>
      ) : (
        w > 0 && geo && (
          <>
            <svg
              width={w}
              height={height}
              className="curve__svg"
              role="group"
              aria-label={`${summary} Use the left and right arrow keys to read individual points.`}
              tabIndex={0}
              onKeyDown={onKey}
              onFocus={() => active == null && setActive(n - 1)}
              onBlur={() => setActive(null)}
              onPointerMove={(e) => pick(e.clientX)}
              onPointerDown={(e) => pick(e.clientX)}
              onPointerLeave={() => setActive(null)}
            >
              <defs>
                <linearGradient id={`g${gid}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity="0.30" />
                  <stop offset="100%" stopColor={color} stopOpacity="0" />
                </linearGradient>
              </defs>
              {geo.ticks.map((t) => (
                <g key={t}>
                  <line x1={m.l} x2={w - m.r} y1={geo.y(t)} y2={geo.y(t)} className="curve__grid" />
                  <text x={m.l - 8} y={geo.y(t)} dy="0.32em" textAnchor="end" className="curve__tick">{fmtUsd(t, t % 1 === 0 ? 0 : 2)}</text>
                </g>
              ))}
              {geo.firsts.map((i) => <line key={`d${i}`} x1={geo.x(i)} x2={geo.x(i)} y1={m.t} y2={m.t + ih} className="curve__day" />)}
              {geo.labels.map((i) => <text key={`l${i}`} x={geo.x(i)} y={height - 8} textAnchor="middle" className="curve__tick">{fmtDate(points[i].ts)}</text>)}
              <motion.path d={geo.area} fill={`url(#g${gid})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.9, delay: reduce ? 0 : 0.7 }} />
              <line x1={m.l} x2={w - m.r} y1={geo.y(baseline)} y2={geo.y(baseline)} className="curve__base" />
              <text x={w - m.r} y={geo.y(baseline) - 6} textAnchor="end" className="curve__baseLabel">{baselineLabel} {fmtUsd(baseline, 0)}</text>
              <motion.path d={geo.line} fill="none" stroke={color} strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.5, ease: [0.22, 1, 0.36, 1] }} />
              {ap && (
                <g>
                  <line x1={geo.x(active as number)} x2={geo.x(active as number)} y1={m.t} y2={m.t + ih} className="curve__cross" />
                  <circle cx={geo.x(active as number)} cy={geo.y(ap.equity)} r="5" fill="var(--bg0)" stroke={color} strokeWidth="2.5" />
                </g>
              )}
              {!ap && <circle cx={geo.x(n - 1)} cy={geo.y(lastPt.equity)} r="4" fill={color} className="curve__end" />}
            </svg>
            {ap && (
              <div className="curve__tip" style={{ left: tipLeft }} role="status">
                <span className="curve__tipTime">{fmtDateTime(ap.ts)}</span>
                <span className="curve__tipVal num">{fmtUsd(ap.equity)}</span>
                <span className={`num tone-${ap.equity - baseline >= 0 ? "gain" : "loss"}`}>
                  {fmtSignedUsd(ap.equity - baseline)} ({fmtSignedPct(((ap.equity - baseline) / baseline) * 100)}) vs start
                </span>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}

/** A tiny line with no axes, for stat tiles. */
export function Sparkline({ values, width = 110, height = 34, tone = "gain" }: { values: number[]; width?: number; height?: number; tone?: "gain" | "loss" | "brass" }) {
  const reduce = useReducedMotion();
  if (values.length < 2) return null;
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const d = values.map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * (width - 4) + 2).toFixed(1)} ${(height - 3 - ((v - lo) / span) * (height - 6)).toFixed(1)}`).join(" ");
  const c = tone === "gain" ? "var(--gain)" : tone === "loss" ? "var(--loss)" : "var(--brass)";
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" className="spark">
      <motion.path d={d} fill="none" stroke={c} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1, ease: "easeOut" }} />
    </svg>
  );
}
