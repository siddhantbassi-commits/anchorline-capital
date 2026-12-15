import type { CSSProperties } from "react";
import type { TradeView } from "@/lib/views";
import { addCalendarDays, isTradingDay, nyDate, nyWallToUtc } from "@/lib/time";
import { exitShort, fmtDate, fmtSignedPct, fmtSignedUsd, tone } from "./format";

const DOW = ["S", "M", "T", "W", "T", "F", "S"];
const dow = (d: string): number => new Date(`${d}T12:00:00Z`).getUTCDay();

/** A swimlane: one row per trade that was bought, a bar from entry to exit (or to now, with a dashed run-out to the date it must be sold by). */
export function TradeTimeline({ trades, now }: { trades: TradeView[]; now: Date }) {
  const taken = trades.filter((t) => t.entryAt && (t.status === "open" || t.status === "closing" || t.status === "closed")).sort((a, b) => (a.entryAt as string).localeCompare(b.entryAt as string));
  if (taken.length === 0) return null;

  const ms = (iso: string) => new Date(iso).getTime();
  const firstDate = nyDate(new Date(taken[0].entryAt as string));
  const ends = taken.map((t) => (t.exitAt ? ms(t.exitAt) : t.exitBy ? nyWallToUtc(t.exitBy, 16).getTime() : now.getTime()));
  const lastDate = nyDate(new Date(Math.max(now.getTime(), ...ends)));
  const t0 = nyWallToUtc(firstDate, 0).getTime();
  const t1 = nyWallToUtc(addCalendarDays(lastDate, 1), 0).getTime();
  const span = t1 - t0;
  const x = (t: number): number => Math.min(100, Math.max(0, ((t - t0) / span) * 100));
  const days: string[] = [];
  for (let d = firstDate; d <= lastDate && days.length < 40; d = addCalendarDays(d, 1)) days.push(d);
  const nowX = x(now.getTime());
  const dayW = 100 / days.length;

  return (
    <div className="swim" role="group" aria-label="Trade timeline">
      <div className="swim__plot">
      <div className="swim__axis" aria-hidden="true">
        <span className="swim__axispad" />
        <div className="swim__days">
          {days.map((d, i) => (
            <span key={d} className={`swim__day ${isTradingDay(d) ? "" : "is-off"}`} style={{ left: `${i * dayW}%`, width: `${dayW}%` }}>
              <i>{DOW[dow(d)]}</i>{Number(d.slice(8, 10))}
            </span>
          ))}
        </div>
      </div>
      <ol className="swim__lanes">
        {taken.map((t) => {
          const start = x(ms(t.entryAt as string));
          const closed = t.status === "closed" && t.exitAt;
          const end = closed ? x(ms(t.exitAt as string)) : nowX;
          const runTo = !closed && t.exitBy ? x(nyWallToUtc(t.exitBy, 16).getTime()) : end;
          const tn = closed ? tone(t.pnl) : "flat";
          const width = Math.max(end - start, 1.2);
          const label = closed
            ? `${t.ticker}: bought ${fmtDate(t.entryAt)}, sold ${fmtDate(t.exitAt)}${t.pnl != null ? `, ${fmtSignedUsd(t.pnl)}${t.returnPct != null ? ` (${fmtSignedPct(t.returnPct)})` : ""}` : ""}, ${exitShort(t.exitReason)}`
            : `${t.ticker}: bought ${fmtDate(t.entryAt)}, still held, must be sold by ${t.exitBy ? fmtDate(t.exitBy) : "n/a"}`;
          const barStyle = { left: `${start}%`, width: `${width}%` } as CSSProperties;
          return (
            <li key={t.id} className="swim__lane">
              <span className="swim__name tkr">{t.ticker}</span>
              <div className="swim__track">
                <div className="swim__grid" aria-hidden="true">{days.map((d, i) => <i key={d} className={isTradingDay(d) ? "" : "is-off"} style={{ left: `${i * dayW}%`, width: `${dayW}%` }} />)}</div>
                {!closed && runTo > end && <span className="swim__run" aria-hidden="true" style={{ left: `${end}%`, width: `${runTo - end}%` }} />}
                <span className={`swim__bar swim__bar--${closed ? tn : "open"}`} style={barStyle} role="img" aria-label={label} title={label}>
                  {!closed && width > 9 && <span className="swim__res num">held</span>}
                </span>
                {closed && t.pnl != null && <span className={`swim__out num tone-${tn}`} style={(start + width > 82 ? { right: `${100 - start}%`, paddingRight: 6 } : { left: `${start + width}%`, paddingLeft: 6 }) as CSSProperties}>{fmtSignedUsd(t.pnl, 0)}</span>}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="swim__overlay" aria-hidden="true"><div className="swim__nowline" style={{ left: `${nowX}%` }} /></div>
      </div>
      <p className="swim__legend"><span><i className="sw sw--now" />Now</span><span><i className="sw sw--gain" />Gain</span><span><i className="sw sw--loss" />Loss</span><span><i className="sw sw--open" />Held now</span><span><i className="sw sw--run" />Time left before it must be sold</span></p>
    </div>
  );
}
