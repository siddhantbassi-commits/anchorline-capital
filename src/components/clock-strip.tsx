"use client";

import { marketClock } from "@/lib/time";
import { useNow } from "./use-now";
import { useLive } from "./providers";

const NY = "America/New_York";
const IST = "Asia/Kolkata";
const tf = (zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });
const df = (zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric" });
const NY_T = tf(NY), IST_T = tf(IST), NY_D = df(NY), IST_D = df(IST);

const PILL: Record<string, { text: string; cls: string }> = {
  open: { text: "Market open", cls: "pill--open" },
  pre: { text: "Pre-market", cls: "pill--pre" },
  after: { text: "After hours", cls: "pill--after" },
  closed: { text: "Market closed", cls: "pill--closed" },
};

function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (x: number) => String(x).padStart(2, "0");
  return d > 0 ? `${d}d ${p(h)}h ${p(m)}m ${p(sec)}s` : `${p(h)}:${p(m)}:${p(sec)}`;
}

/** New York time first and large (the US audience), India time beside it, market status and a live countdown. */
export function ClockStrip() {
  const now = useNow(1000);
  const { live } = useLive();
  const mc = now ? marketClock(now) : null;
  const session = mc?.session ?? live?.market.session ?? "closed";
  const pill = PILL[session];
  const open = session === "open";
  let target: Date | null = null;
  if (mc) target = open ? mc.closeUtc : live?.market.nextOpenIso && new Date(live.market.nextOpenIso).getTime() > (now as Date).getTime() ? new Date(live.market.nextOpenIso) : mc.nextOpenUtc;
  const remaining = now && target ? target.getTime() - now.getTime() : null;

  return (
    <section className="clocks" aria-label="Clocks and market status">
      <div className="clock clock--ny">
        <span className="clock__zone">New York <abbr title="Eastern Time">ET</abbr></span>
        <time className="clock__time num" suppressHydrationWarning>{now ? NY_T.format(now) : "--:--:-- --"}</time>
        <span className="clock__date" suppressHydrationWarning>{now ? NY_D.format(now) : " "}</span>
      </div>
      <div className="clock clock--ist">
        <span className="clock__zone">India <abbr title="India Standard Time">IST</abbr></span>
        <time className="clock__time num" suppressHydrationWarning>{now ? IST_T.format(now) : "--:--:-- --"}</time>
        <span className="clock__date" suppressHydrationWarning>{now ? IST_D.format(now) : " "}</span>
      </div>
      <div className="clock clock--status">
        <span className={`pill ${pill.cls}`}>
          <span className="dot" aria-hidden="true" />
          {pill.text}
        </span>
        <span className="clock__count" role="timer" aria-live="off">
          <span className="clock__count-label">{open ? "Closes in" : "Opens in"}</span>{" "}
          <span className="num" suppressHydrationWarning>{remaining == null ? "--:--:--" : countdown(remaining)}</span>
        </span>
      </div>
    </section>
  );
}
