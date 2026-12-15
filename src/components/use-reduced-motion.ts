"use client";

import { useEffect, useState } from "react";

/** True when the visitor asked their system for less motion. False on the server and for the first client render, so markup matches. */
export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduce(q.matches);
    const on = (e: MediaQueryListEvent) => setReduce(e.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduce;
}
