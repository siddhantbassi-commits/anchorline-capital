import type { CSSProperties } from "react";
import type { CurvePoint } from "@/lib/views";
import { nyDate } from "@/lib/time";
import { fmtDate, fmtSignedPct, fmtSignedUsd, tone } from "./format";

interface Day { date: string; close: number; delta: number; pct: number; partial: boolean }

/** One cell per trading day: the change in portfolio value from the previous close (or from the start), taken from the recorded equity readings. */
export function DayStrip({ points, baseline, today, subject = "The portfolio" }: { points: CurvePoint[]; baseline: number; today: string; subject?: string }) {
  const last = new Map<string, number>();
  for (const p of points) last.set(nyDate(new Date(p.ts)), p.equity);
  const dates = [...last.keys()].sort();
  const days: Day[] = [];
  let prev = baseline;
  for (const d of dates) {
    const close = last.get(d) as number;
    days.push({ date: d, close, delta: close - prev, pct: prev ? ((close - prev) / prev) * 100 : 0, partial: d === today });
    prev = close;
  }
  if (days.length === 0) {
    return <p className="muted small">Day-by-day results appear after the first market day has been recorded.</p>;
  }
  const max = Math.max(...days.map((d) => Math.abs(d.delta)), 0.01);
  const summary = `${subject}, day by day: ${days.map((d) => `${fmtDate(d.date)} ${fmtSignedUsd(d.delta, 0)} (${fmtSignedPct(d.pct)})${d.partial ? " so far" : ""}`).join("; ")}.`;
  return (
    <div className="daystrip">
      <p className="sr-only">{summary}</p>
      <ol className="daystrip__row" aria-hidden="true">
        {days.map((d) => {
          const t = tone(d.delta, 0.5);
          const a = t === "flat" ? 0 : 0.14 + 0.26 * (Math.abs(d.delta) / max);
          const rgb = t === "gain" ? "var(--heat-gain)" : "var(--heat-loss)";
          return (
            <li key={d.date} className={`daystrip__cell tone-${t === "flat" ? "flat" : "ink"}`} style={{ background: t === "flat" ? "var(--t2)" : `rgba(${rgb}, ${a.toFixed(2)})` } as CSSProperties} title={`${fmtDate(d.date)}: ${fmtSignedUsd(d.delta)} (${fmtSignedPct(d.pct)})${d.partial ? ", day in progress" : ""}`}>
              <span className="daystrip__date">{fmtDate(d.date)}</span>
              <span className="daystrip__val num">{fmtSignedUsd(d.delta, 0)}</span>
              <span className="daystrip__pct num">{fmtSignedPct(d.pct)}{d.partial ? " · so far" : ""}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
