import type { Metadata } from "next";
import { Suspense } from "react";
import { AnandHero } from "@/components/live-panels";
import { CountUp } from "@/components/count-up";
import { DayStrip } from "@/components/day-strip";
import { EquityCurve } from "@/components/lazy-charts";
import { fmtDate, fmtSignedPct, fmtSignedUsd, fmtUsd, firstSentence, tone } from "@/components/format";
import { PaceMeter } from "@/components/pace-meter";
import { Reveal } from "@/components/reveal";
import { AnandSkeleton } from "@/components/skeletons";
import { nyDate } from "@/lib/time";
import { getAnandView, START_EQUITY, type TradeView } from "@/lib/views";
import { getData } from "../_lib/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mr Anand: a calm summary" };

const PLAIN_EXIT: Record<string, string> = {
  time_limit: "Sold on schedule, as our rules require within a few days.",
  stop_loss: "Sold early to protect against a larger loss.",
  take_profit: "Sold after it reached the goal we set for it.",
  pilot_end: "Sold because the pilot period ended.",
  conditions_tightened: "Sold because the rules were tightened.",
};

/** The reason in one plain line: the headline that triggered the trade and who reported it. */
const why = (t: TradeView, max: number): string => (t.newsTitle ? `Because of the news: \u201C${t.newsTitle.slice(0, max)}\u201D${t.sourceName ? ` (${t.sourceName})` : ""}.` : firstSentence(t.reason, max));

function activity(t: TradeView): { title: string; body: string; meta: string; tone: "gain" | "loss" | "flat" } {
  const name = t.company ?? t.ticker;
  if (t.status === "closed") {
    const r = t.returnPct ?? 0;
    return { title: `${name}: ${r >= 0 ? "a gain" : "a loss"} of ${Math.abs(r).toFixed(2)}%`, body: `${why(t, 170)} ${t.exitReason ? PLAIN_EXIT[t.exitReason] ?? "" : ""}`.trim(), meta: `Bought ${fmtDate(t.entryAt)}, sold ${fmtDate(t.exitAt)}${t.pnl != null ? ` · ${fmtSignedUsd(t.pnl, 0)}` : ""}`, tone: tone(t.pnl) };
  }
  if (t.status === "open" || t.status === "closing") return { title: `Holding ${name}`, body: why(t, 190), meta: `Bought ${fmtDate(t.entryAt)} · will be sold by ${fmtDate(t.exitBy)}`, tone: "flat" };
  if (t.status === "planned" || t.status === "submitted") return { title: `Planned for the open: ${name}`, body: why(t, 190), meta: fmtDate(t.createdAt), tone: "flat" };
  return { title: `Did not buy ${name}`, body: t.note ?? firstSentence(t.reason, 190), meta: fmtDate(t.createdAt), tone: "flat" };
}

function Tile({ label, children, sub }: { label: string; children: React.ReactNode; sub: React.ReactNode }) {
  return (
    <div className="card tile">
      <p className="tile__label">{label}</p>
      <p className="tile__value">{children}</p>
      <p className="tile__sub">{sub}</p>
    </div>
  );
}

export default function AnandPage() {
  return (
    <div className="wrap page page--calm">
      <Suspense fallback={<AnandSkeleton />}>
        <AnandBody />
      </Suspense>
    </div>
  );
}

async function AnandBody() {
  const now = new Date();
  const v = await getAnandView(await getData(), now);
  const best = v.bestTrade, worst = v.worstTrade;
  return (
    <>
      <Reveal><AnandHero initial={v.live} headline={v.headline} completed={v.pace.completed} open={v.pace.open} /></Reveal>

      <Reveal delay={0.1} className="card chart-card chart-card--calm">
        <header className="card__head"><h2 className="h3">How the portfolio has moved</h2></header>
        <EquityCurve points={v.curve} baseline={START_EQUITY} baselineLabel="Start" height={320} />
      </Reveal>

      <Reveal delay={0.12} className="card"><header className="card__head"><h2 className="h3">Day by day</h2><span className="muted small">Change in portfolio value on each trading day</span></header><DayStrip points={v.curve} baseline={START_EQUITY} today={nyDate(now)} /></Reveal>

      <div className="tiles">
        <Reveal delay={0.15}>
          <Tile label="Win rate" sub={v.closedCount ? `${Math.round(((v.winRatePct ?? 0) / 100) * v.closedCount)} of ${v.closedCount} finished trades made money` : "Shown once the first trade is finished"}>
            {v.winRatePct == null ? <span className="muted">Not yet</span> : <CountUp value={v.winRatePct} kind="pct" duration={1.2} />}
          </Tile>
        </Reveal>
        <Reveal delay={0.2}>
          <Tile label="Best trade" sub={best ? `${best.company ?? best.ticker}, ${fmtDate(best.exitAt)}` : "No finished trades yet"}>
            {best && best.returnPct != null ? <><span className="tile__tkr">{best.ticker}</span> <span className={`num tone-${tone(best.returnPct)}`}>{fmtSignedPct(best.returnPct)}</span></> : <span className="muted">Not yet</span>}
          </Tile>
        </Reveal>
        <Reveal delay={0.25}>
          <Tile label="Toughest trade" sub={worst ? `${worst.company ?? worst.ticker}, ${fmtDate(worst.exitAt)}` : "No finished trades yet"}>
            {worst && worst.returnPct != null ? <><span className="tile__tkr">{worst.ticker}</span> <span className={`num tone-${tone(worst.returnPct)}`}>{fmtSignedPct(worst.returnPct)}</span></> : <span className="muted">Not yet</span>}
          </Tile>
        </Reveal>
      </div>

      <Reveal delay={0.3} className="card"><header className="card__head"><h2 className="h3">Progress toward the pilot goal</h2></header><PaceMeter pace={v.pace} compact /></Reveal>

      <section aria-labelledby="recent-h" className="section section--calm">
        <header className="sechead"><h2 id="recent-h">Recent activity</h2><p className="sechead__lede">In plain words, the latest things the system did.</p></header>
        {v.recent.length === 0 ? (
          <div className="empty"><p className="empty__title">The system has not traded yet</p><p>First orders are placed at the US open (9:30 AM New York). Each one will be explained here in a sentence or two.</p></div>
        ) : (
          <ul className="activity">
            {v.recent.map((t, i) => {
              const a = activity(t);
              return (
                <Reveal as="li" key={t.id} delay={0.35 + i * 0.06} className={`card act act--${a.tone}`}>
                  <h3 className="act__title">{a.title}</h3>
                  <p className="act__body">{a.body}</p>
                  <p className="act__meta">{a.meta}</p>
                </Reveal>
              );
            })}
          </ul>
        )}
      </section>
      <p className="muted small center">Total portfolio value {fmtUsd(v.live.equity, 0)}. Practice money only.</p>
    </>
  );
}
