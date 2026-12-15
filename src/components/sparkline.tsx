import { useId } from "react";

/** A tiny line with no axes, for stat tiles. Drawn in with CSS, so it works as a server component. */
export function Sparkline({ values, width = 110, height = 34, tone = "gain" }: { values: number[]; width?: number; height?: number; tone?: "gain" | "loss" | "brass" }) {
  const gid = useId().replace(/:/g, "");
  if (values.length < 2) return null;
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * (width - 4) + 2, height - 3 - ((v - lo) / span) * (height - 6)] as const);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const area = `${d} L${pts[pts.length - 1][0].toFixed(1)} ${height} L${pts[0][0].toFixed(1)} ${height} Z`;
  const c = tone === "gain" ? "var(--gain)" : tone === "loss" ? "var(--loss)" : "var(--brass)";
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" className="spark">
      <defs>
        <linearGradient id={`s${gid}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={c} stopOpacity="0.28" /><stop offset="100%" stopColor={c} stopOpacity="0" /></linearGradient>
      </defs>
      <path d={area} fill={`url(#s${gid})`} className="fade-in" />
      <path d={d} fill="none" stroke={c} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" pathLength={1} className="draw" />
    </svg>
  );
}
