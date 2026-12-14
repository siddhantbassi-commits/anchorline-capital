"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";

/** Staggered entrance: a short rise and fade. `delay` is in seconds; lists pass index * 0.06. */
export function Reveal({ children, delay = 0, className, as = "div" }: { children: ReactNode; delay?: number; className?: string; as?: "div" | "section" | "li" | "article" }) {
  const M = motion[as];
  return (
    <M className={className} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, delay: Math.min(delay, 0.7), ease: [0.22, 1, 0.36, 1] }}>
      {children}
    </M>
  );
}
