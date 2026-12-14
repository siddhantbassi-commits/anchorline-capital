import type { PlanView, TradeView } from "@/lib/views";
import { addCalendarDays, isTradingDay, nyDate } from "@/lib/time";
import { fmtDayLong } from "./format";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dowMon = (d: string): number => (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7;
const dayNum = (d: string): number => Number(d.slice(8, 10));

/** A small calendar of the pilot window: which days are sessions, today, and what the desk did on each. */
export function SessionCalendar({ pilotStart, pilotEnd, today, trades, plans }: { pilotStart: string; pilotEnd: string; today: string; trades: TradeView[]; plans: PlanView[] }) {
  const buys: Record<string, number> = {};
  const sells: Record<string, number> = {};
  for (const t of trades) {
    if (t.entryAt && (t.status === "open" || t.status === "closing" || t.status === "closed")) { const d = nyDate(new Date(t.entryAt)); buys[d] = (buys[d] ?? 0) + 1; }
    if (t.exitAt && t.status === "closed") { const d = nyDate(new Date(t.exitAt)); sells[d] = (sells[d] ?? 0) + 1; }
  }
  const quiet = new Set(plans.filter((p) => p.quiet).map((p) => p.tradeDate));
  const planned = new Set(plans.map((p) => p.tradeDate));
  const all = [pilotStart, pilotEnd, today, ...Object.keys(buys), ...Object.keys(sells), ...planned].sort();
  let from = all[0], to = all[all.length - 1];
  from = addCalendarDays(from, -dowMon(from));
  to = addCalendarDays(to, 6 - dowMon(to));
  const days: string[] = [];
  for (let d = from; d <= to && days.length < 28; d = addCalendarDays(d, 1)) days.push(d);

  return (
    <div className="cal">
      <div className="cal__dow" aria-hidden="true">{DOW.map((d) => <span key={d}>{d}</span>)}</div>
      <ol className="cal__grid">
        {days.map((d) => {
          const td = isTradingDay(d);
          const inPilot = d >= pilotStart && d <= pilotEnd;
          const b = buys[d] ?? 0, s = sells[d] ?? 0;
          const q = quiet.has(d);
          const label = `${fmtDayLong(d)}: ${!td ? "market closed" : q ? "quiet day, no trades" : b || s ? `${b} bought, ${s} sold` : d > today ? "upcoming session" : "session, no trades recorded"}${inPilot ? ", inside the pilot window" : ""}${d === today ? ", today" : ""}`;
          return (
            <li key={d} className={`cal__day ${!td ? "is-off" : ""} ${inPilot ? "is-pilot" : ""} ${d === today ? "is-today" : ""}`} aria-label={label} title={label}>
              <span className="cal__num">{dayNum(d)}</span>
              {td && (q ? <span className="cal__tag cal__tag--quiet">quiet</span> : b || s ? <span className="cal__tag num">{b ? `+${b}` : ""}{b && s ? " " : ""}{s ? `−${s}` : ""}</span> : null)}
            </li>
          );
        })}
      </ol>
      <p className="cal__legend"><span><i className="sw sw--pilot" />Pilot window</span><span><i className="sw sw--today" />Today</span><span className="num">+n bought</span><span className="num">&minus;n sold</span></p>
    </div>
  );
}
