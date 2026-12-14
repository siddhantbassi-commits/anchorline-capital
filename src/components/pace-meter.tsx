"use client";

import { motion, useReducedMotion } from "motion/react";
import type { PaceView } from "@/lib/views";
import { fmtDate } from "./format";

/** "N of 20 completed trades": one segment per trade, solid when completed, outlined while open. */
export function PaceMeter({ pace, compact = false }: { pace: PaceView; compact?: boolean }) {
  const reduce = useReducedMotion();
  const segs = Array.from({ length: pace.target }, (_, i) => (i < pace.completed ? "done" : i < pace.completed + pace.open ? "open" : "todo"));
  const remaining = Math.max(0, pace.target - pace.completed);
  return (
    <div className={`pace ${compact ? "pace--compact" : ""}`}>
      <div className="pace__head">
        <p className="pace__big"><span className="num">{pace.completed}</span> <span className="pace__of">of {pace.target} completed trades</span></p>
        {!compact && <span className={`badge ${pace.onTrack ? "badge--gain" : "badge--warn"}`}>{pace.onTrack ? "On track" : "Needs a faster pace"}</span>}
      </div>
      <div className="pace__bar" role="img" aria-label={`${pace.completed} of ${pace.target} trades completed, ${pace.open} open now`}>
        {segs.map((s, i) => (
          <motion.span key={i} className={`pace__seg pace__seg--${s}`} initial={reduce ? false : { scaleY: 0.2, opacity: 0 }} animate={{ scaleY: 1, opacity: 1 }} transition={{ delay: 0.15 + i * 0.035, duration: 0.4, ease: "easeOut" }} />
        ))}
      </div>
      <p className="pace__note">
        {pace.open} open now
        {" · "}
        {remaining === 0 ? "target reached" : `${remaining} more to go`}
        {" · "}
        {pace.sessionsLeft} trading session{pace.sessionsLeft === 1 ? "" : "s"} left until {fmtDate(pace.deadline)}
      </p>
    </div>
  );
}
