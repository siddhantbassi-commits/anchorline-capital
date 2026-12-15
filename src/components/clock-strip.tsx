"use client";

import { marketClock } from "@/lib/time";
import { useNow } from "./use-now";
import { useLive } from "./providers";

const NY = "America/New_York";
const IST = "Asia/Kolkata";
const tf = (zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });
const df = (zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric" });
const hm = new Intl.DateTimeFormat("en-US", { timeZone: NY, hour: "numeric", minute: "2-digit", hour12: true });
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

  // The trading day as a bar: pre-market (5.5 hours before the open), the regular session, after hours (4 hours after the close).
  let bar: { pre: number; reg: number; after: number; at: number | null; labels: string[] } | null = null;
  if (mc && mc.tradingDay) {
    const H = 3_600_000;
    const s0 = mc.openUtc.getTime() - 5.5 * H, s1 = mc.openUtc.getTime(), s2 = mc.closeUtc.getTime(), s3 = s2 + 4 * H;
    const tot = s3 - s0;
    const t = (now as Date).getTime();
    bar = { pre: ((s1 - s0) / tot) * 100, reg: ((s2 - s1) / tot) * 100, after: ((s3 - s2) / tot) * 100, at: t >= s0 && t <= s3 ? ((t - s0) / tot) * 100 : null, labels: [hm.format(new Date(s0)), hm.format(mc.openUtc), hm.format(mc.closeUtc), hm.format(new Date(s3))] };
  }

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
      <div className="clock__day" aria-hidden={bar ? undefined : true}>
        {bar ? (
          <>
            <div className="sessbar" role="img" aria-label={`Trading day, New York time: pre-market from ${bar.labels[0]}, regular session ${bar.labels[1]} to ${bar.labels[2]}, after hours until ${bar.labels[3]}. Now: ${PILL[session].text.toLowerCase()}.`}>
              <span className="sessbar__seg sessbar__seg--pre" style={{ width: `${bar.pre}%` }} />
              <span className="sessbar__seg sessbar__seg--reg" style={{ width: `${bar.reg}%` }} />
              <span className="sessbar__seg sessbar__seg--after" style={{ width: `${bar.after}%` }} />
              {bar.at != null && <i className="sessbar__now" style={{ left: `${bar.at}%` }} />}
            </div>
            <div className="sessbar__labels" aria-hidden="true"><span>{bar.labels[0]}</span><span>Open {bar.labels[1]}</span><span>Close {bar.labels[2]}</span><span>{bar.labels[3]}</span></div>
          </>
        ) : (
          <p className="sessbar__off">{mc && !mc.tradingDay ? "No US trading session today." : "\u00a0"}</p>
        )}
      </div>
    </section>
  );
}
