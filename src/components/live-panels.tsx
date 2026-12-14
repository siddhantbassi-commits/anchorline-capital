"use client";

import { useNow } from "./use-now";
import { CountUp } from "./count-up";
import { Sparkline } from "./equity-curve";
import { fmtSignedPct, fmtSignedUsd, fmtUsd, tone } from "./format";
import { useLive, useLiveOr } from "./providers";
import type { LiveState } from "@/lib/views";

/** "Live, updated 4 seconds ago" or an honest note that stored values are shown. */
export function LiveStamp({ initial }: { initial?: LiveState | null }) {
  const { live, status, receivedAt } = useLive();
  const now = useNow(1000);
  const state = live ?? initial ?? null;
  if (!state) return <span className="stamp stamp--idle">Waiting for the first reading&hellip;</span>;
  if (state.source === "recorded") return <span className="stamp stamp--idle"><span className="dot dot--idle" aria-hidden="true" /> Showing the last recorded values: the live price feed is not reachable.</span>;
  const secs = receivedAt && now ? Math.max(0, Math.round((now.getTime() - receivedAt) / 1000)) : null;
  return (
    <span className={`stamp ${status === "error" ? "stamp--warn" : ""}`}>
      <span className={`dot ${status === "error" ? "dot--warn" : "dot--live"}`} aria-hidden="true" />
      {status === "error" ? "Reconnecting. Showing the last reading." : secs == null ? "Live" : secs < 2 ? "Live, updated just now" : `Live, updated ${secs}s ago`}
    </span>
  );
}

function Stat({ label, children, sub, tone: t = "flat" }: { label: string; children: React.ReactNode; sub?: React.ReactNode; tone?: "gain" | "loss" | "flat" }) {
  return (
    <div className="stat">
      <dt className="stat__label">{label}</dt>
      <dd className={`stat__value tone-${t}`}>{children}</dd>
      {sub && <dd className="stat__sub">{sub}</dd>}
    </div>
  );
}

/** Landing page hero numbers. */
export function PortfolioHeadline({ initial, curveValues }: { initial: LiveState | null; curveValues: number[] }) {
  const l = useLiveOr(initial);
  if (!l) return <p className="muted">Live figures are not available right now. Please check back in a moment.</p>;
  const t = tone(l.totalPnl, 0.5);
  return (
    <div className="headline">
      <div className="headline__main">
        <span className="eyebrow">Portfolio value</span>
        <p className="headline__value"><CountUp value={l.equity} kind="usd" from={l.equity - Math.max(500, Math.abs(l.totalPnl))} duration={1.4} flash /></p>
        <p className={`headline__delta tone-${t}`}>
          <CountUp value={l.totalPnl} kind="signedUsd" flash /> <span className="muted">since the start</span> <span className="sep" aria-hidden="true">&middot;</span> <CountUp value={l.totalPnlPct} kind="signedPct" flash />
        </p>
      </div>
      <div className="headline__side">
        <Sparkline values={curveValues} tone={t === "loss" ? "loss" : "gain"} width={140} height={44} />
        <p className="stat__sub">Today <span className={`num tone-${tone(l.dayChange, 0.5)}`}>{fmtSignedUsd(l.dayChange)} ({fmtSignedPct(l.dayChangePct)})</span></p>
        <LiveStamp initial={initial} />
      </div>
    </div>
  );
}

/** Karthik overview row. */
export function KarthikKpis({ initial, costLabel, costValue }: { initial: LiveState; costLabel: string; costValue: React.ReactNode }) {
  const l = useLiveOr(initial) as LiveState;
  return (
    <>
      <div className="kpis__head"><LiveStamp initial={initial} /></div>
      <dl className="kpis">
        <Stat label="Portfolio value" sub={<>{fmtUsd(l.cash, 0)} cash &middot; {fmtUsd(l.invested, 0)} invested</>}><CountUp value={l.equity} kind="usd" from={l.equity * 0.97} flash /></Stat>
        <Stat label="Today" tone={tone(l.dayChange, 0.5)} sub={<CountUp value={l.dayChangePct} kind="signedPct" />}><CountUp value={l.dayChange} kind="signedUsd" flash /></Stat>
        <Stat label="Since the start" tone={tone(l.totalPnl, 0.5)} sub={<CountUp value={l.totalPnlPct} kind="signedPct" />}><CountUp value={l.totalPnl} kind="signedUsd" flash /></Stat>
        <Stat label="Open positions" sub={<>{l.positions.length ? `${((l.invested / l.equity) * 100).toFixed(1)}% of the portfolio` : "all in cash"}</>}><CountUp value={l.positions.length} kind="int" duration={0.8} /></Stat>
        <Stat label={costLabel} sub="Estimated, list prices">{costValue}</Stat>
      </dl>
    </>
  );
}

/** Mr Anand's single hero number. */
export function AnandHero({ initial, headline, completed, open }: { initial: LiveState; headline: string; completed: number; open: number }) {
  const { live } = useLive();
  const l = (live ?? initial) as LiveState;
  const t = tone(l.totalPnl, 0.5);
  // Same sentence as the server's headline, rebuilt from the latest reading so the words and the big number never disagree.
  const up = l.totalPnl >= 0;
  const sentence = live
    ? `The pilot portfolio is ${up ? "up" : "down"} ${Math.abs(l.totalPnlPct).toFixed(2)}% since the start ($${Math.abs(l.totalPnl).toLocaleString("en-US", { maximumFractionDigits: 0 })} ${up ? "ahead" : "behind"}), with ${completed} trades completed and ${open} open.`
    : headline;
  return (
    <div className="anand-hero">
      <h1 className="anand-hero__sentence">{sentence}</h1>
      <div className="anand-hero__figure">
        <span className="eyebrow">Total return since the start</span>
        <p className={`anand-hero__num tone-${t}`}><CountUp value={l.totalPnlPct} kind="signedPct" duration={1.6} flash /></p>
        <p className="anand-hero__sub">
          <span className={`num tone-${t}`}>{fmtSignedUsd(l.totalPnl, 0)}</span> on a $100,000 practice portfolio, now worth <span className="num">{fmtUsd(l.equity, 0)}</span>
        </p>
        <LiveStamp initial={initial} />
      </div>
    </div>
  );
}

/** The family's slice, recomputed from each live reading. */
export function FamilyHero({ initial, sharePct, familyName }: { initial: LiveState; sharePct: number; familyName: string }) {
  const l = useLiveOr(initial) as LiveState;
  const s = sharePct / 100;
  const value = l.equity * s, pnl = l.totalPnl * s, day = l.dayChange * s;
  return (
    <div className="family-hero">
      <p className="eyebrow">{familyName}</p>
      <h1 className="family-hero__title">Your family&rsquo;s share</h1>
      <p className="family-hero__value"><CountUp value={value} kind="usd" from={value * 0.96} duration={1.5} flash /></p>
      <p className="family-hero__meta">{sharePct.toFixed(1)}% of the practice portfolio</p>
      <dl className="family-hero__pair">
        <div><dt>Today</dt><dd className={`num tone-${tone(day, 0.005)}`}><CountUp value={day} kind="signedUsd" flash /></dd></div>
        <div><dt>Since the start</dt><dd className={`num tone-${tone(pnl, 0.005)}`}><CountUp value={pnl} kind="signedUsd" flash /> <span className="muted">({fmtSignedPct(l.totalPnlPct)})</span></dd></div>
      </dl>
      <LiveStamp initial={initial} />
    </div>
  );
}
