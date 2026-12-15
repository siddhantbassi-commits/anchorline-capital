"use client";

import { useEffect, useRef, useState } from "react";
import { formatKind, type NumKind } from "./format";
import { useReducedMotion } from "./use-reduced-motion";

interface Props {
  value: number;
  kind: NumKind;
  /** Where the very first count-up starts. */
  from?: number;
  duration?: number;
  className?: string;
  /** Briefly tint the number green or red when it changes after the first paint. */
  flash?: boolean;
}

const easeOut = (t: number): number => 1 - Math.pow(1 - t, 4);

/** A number that counts up on load and glides to new values. The server renders the final value, so it reads correctly without JavaScript, and reduced motion shows the final value straight away. */
export function CountUp({ value, kind, duration = 1.1, className = "", flash = false }: Props) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  const shownRef = useRef(value);
  const first = useRef(true);
  const [dir, setDir] = useState<"up" | "down" | null>(null);

  useEffect(() => {
    if (reduce) {
      shownRef.current = value;
      setShown(value);
      first.current = false;
      return;
    }
    const isFirst = first.current;
    first.current = false;
    // The first paint shows the real figure at once (a screenshot or a slow connection must never catch a half-counted number); later changes glide.
    const start = isFirst ? value : shownRef.current;
    let timer: number | undefined;
    if (!isFirst && flash && value !== shownRef.current) {
      setDir(value > shownRef.current ? "up" : "down");
      timer = window.setTimeout(() => setDir(null), 1100);
    }
    const ms = (isFirst ? duration : 0.7) * 1000;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      const v = p >= 1 ? value : start + (value - start) * easeOut(p);
      shownRef.current = v;
      setShown(v);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      if (timer) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, reduce]);

  return <span className={`num ${dir ? `flash-${dir}` : ""} ${className}`}>{formatKind(kind, shown)}</span>;
}
