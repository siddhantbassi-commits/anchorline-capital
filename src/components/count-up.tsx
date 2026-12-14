"use client";

import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { formatKind, type NumKind } from "./format";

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

/** A number that counts up on load and glides to new values. The server renders the final value, so it reads correctly without JavaScript. */
export function CountUp({ value, kind, from = 0, duration = 1.1, className = "", flash = false }: Props) {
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
    const start = isFirst ? from : shownRef.current;
    let timer: number | undefined;
    if (!isFirst && flash && value !== shownRef.current) {
      setDir(value > shownRef.current ? "up" : "down");
      timer = window.setTimeout(() => setDir(null), 1100);
    }
    const controls = animate(start, value, {
      duration: isFirst ? duration : 0.7,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => {
        shownRef.current = v;
        setShown(v);
      },
      onComplete: () => {
        shownRef.current = value;
        setShown(value);
      },
    });
    return () => {
      controls.stop();
      if (timer) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, reduce]);

  return <span className={`num ${dir ? `flash-${dir}` : ""} ${className}`}>{formatKind(kind, shown)}</span>;
}
