"use client";

import { MotionConfig } from "motion/react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LiveState } from "@/lib/views";

interface LiveCtx {
  /** Latest state from /api/live, or null until the first answer. */
  live: LiveState | null;
  /** "loading" before the first answer, "ok" while polling works, "error" when the last poll failed. */
  status: "loading" | "ok" | "error";
  /** When the last good answer arrived (ms since epoch). */
  receivedAt: number | null;
}

const Ctx = createContext<LiveCtx>({ live: null, status: "loading", receivedAt: null });
export const useLive = (): LiveCtx => useContext(Ctx);

/** Prefers the freshest polled value and falls back to what the server rendered. */
export function useLiveOr(initial: LiveState | null | undefined): LiveState | null {
  const { live } = useLive();
  return live ?? initial ?? null;
}

const POLL_MS = 10_000;

export function Providers({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LiveCtx>({ live: null, status: "loading", receivedAt: null });
  const busy = useRef(false);

  useEffect(() => {
    let stop = false;
    const poll = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const r = await fetch("/api/live", { cache: "no-store" });
        const j = (await r.json()) as { ok: boolean; live?: LiveState };
        if (stop) return;
        if (j.ok && j.live) setState({ live: j.live, status: "ok", receivedAt: Date.now() });
        else setState((s) => ({ ...s, status: "error" }));
      } catch {
        if (!stop) setState((s) => ({ ...s, status: "error" }));
      } finally {
        busy.current = false;
      }
    };
    void poll();
    const id = window.setInterval(() => {
      if (!document.hidden) void poll();
    }, POLL_MS);
    const onVis = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const value = useMemo(() => state, [state]);
  return (
    <MotionConfig reducedMotion="user">
      <Ctx.Provider value={value}>{children}</Ctx.Provider>
    </MotionConfig>
  );
}
