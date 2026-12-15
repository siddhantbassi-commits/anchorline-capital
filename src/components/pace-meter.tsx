import type { CSSProperties } from "react";
import type { PaceView } from "@/lib/views";
import { fmtDate } from "./format";

/** The ring: completed trades solid, trades still open as a lighter arc, out of the target. */
function PaceRing({ pace }: { pace: PaceView }) {
  const r = 40, c = 2 * Math.PI * r;
  const target = Math.max(1, pace.target);
  const done = Math.min(1, pace.completed / target);
  const open = Math.min(1 - done, pace.open / target);
  return (
    <div className="pacering" aria-hidden="true">
      <svg width="104" height="104" viewBox="0 0 104 104">
        <circle cx="52" cy="52" r={r} className="pacering__track" fill="none" strokeWidth="9" />
        <circle cx="52" cy="52" r={r} fill="none" strokeWidth="9" strokeLinecap="round" transform="rotate(-90 52 52)" className="pacering__open ring__arc" style={{ "--c": c, "--to": c * (1 - done - open) } as CSSProperties} strokeDasharray={c} />
        <circle cx="52" cy="52" r={r} fill="none" strokeWidth="9" strokeLinecap="round" transform="rotate(-90 52 52)" className="pacering__done ring__arc" style={{ "--c": c, "--to": c * (1 - done) } as CSSProperties} strokeDasharray={c} />
      </svg>
      <span className="pacering__n num">{pace.completed}<small>/{pace.target}</small></span>
    </div>
  );
}

/** "N of 20 completed trades": a ring and one segment per trade, solid when completed, outlined while open. */
export function PaceMeter({ pace, compact = false }: { pace: PaceView; compact?: boolean }) {
  const segs = Array.from({ length: pace.target }, (_, i) => (i < pace.completed ? "done" : i < pace.completed + pace.open ? "open" : "todo"));
  const remaining = Math.max(0, pace.target - pace.completed - pace.open);
  return (
    <div className={`pace ${compact ? "pace--compact" : ""}`}>
      <div className="pace__top">
        <PaceRing pace={pace} />
        <div className="pace__main">
          <div className="pace__head">
            <p className="pace__big"><span className="num">{pace.completed}</span> <span className="pace__of">of {pace.target} completed trades</span></p>
            {!compact && <span className={`badge ${pace.onTrack ? "badge--gain" : "badge--warn"}`}>{pace.onTrack ? "On track" : "Needs a faster pace"}</span>}
          </div>
          <p className="pace__note">
            {pace.open} open now
            {" · "}
            {remaining === 0 ? "enough open or completed to reach the target" : `${remaining} more needed beyond these`}
            {" · "}
            {pace.sessionsLeft} trading session{pace.sessionsLeft === 1 ? "" : "s"} left until {fmtDate(pace.deadline)}
          </p>
        </div>
      </div>
      <div className="pace__bar" role="img" aria-label={`${pace.completed} of ${pace.target} trades completed, ${pace.open} open now`}>
        {segs.map((s, i) => (
          <span key={i} className={`pace__seg pace__seg--${s}`} style={{ "--i": i } as CSSProperties} />
        ))}
      </div>
    </div>
  );
}
