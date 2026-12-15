import type { CSSProperties, ReactNode } from "react";

/** Staggered entrance: a short rise and fade, done in CSS so it costs no JavaScript. `delay` is in seconds; lists pass index * 0.06. Reduced motion is handled globally. */
export function Reveal({ children, delay = 0, className, as = "div" }: { children: ReactNode; delay?: number; className?: string; as?: "div" | "section" | "li" | "article" }) {
  const Tag = as;
  return (
    <Tag className={`rise ${className ?? ""}`.trim()} style={{ "--d": `${Math.min(delay, 0.7)}s` } as CSSProperties}>
      {children}
    </Tag>
  );
}
