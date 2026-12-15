import type { Metadata } from "next";
import { Suspense } from "react";
import { CountUp } from "@/components/count-up";
import { AllocationCard } from "@/components/allocation";
import { DayStrip } from "@/components/day-strip";
import { EquityCurve } from "@/components/lazy-charts";
import { fmtInr } from "@/components/format";
import { AuditSection, ConditionsSection, CostSection, EmailsSection, HealthPanel, PlansSection, RiskCard } from "@/components/karthik-sections";
import { KarthikKpis } from "@/components/live-panels";
import { PaceMeter } from "@/components/pace-meter";
import { PositionsGrid } from "@/components/positions-grid";
import { Reveal } from "@/components/reveal";
import { SectionNav } from "@/components/section-nav";
import { KarthikSkeleton, PageHeadSkel } from "@/components/skeletons";
import { SessionCalendar } from "@/components/session-calendar";
import { TradeTimeline } from "@/components/trade-timeline";
import { TradesTable, type AnyRow } from "@/components/trades-table";
import { TrustGauge, TrustMoves } from "@/components/trust-gauge";
import { currentConditions } from "@/lib/store";
import { EVENT_LABEL } from "@/lib/strategy/plan";
import { nyDate } from "@/lib/time";
import { brokerMatch, getKarthikView, START_EQUITY, type SourceView, type TrustMove } from "@/lib/views";
import { getData } from "../_lib/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Karthik: the full picture" };

const NAV = [
  { id: "overview", label: "Overview" },
  { id: "trades", label: "Trades" },
  { id: "plan", label: "Today's plan" },
  { id: "positions", label: "Positions" },
  { id: "sources", label: "Sources & learning" },
  { id: "conditions", label: "Conditions" },
  { id: "emails", label: "Emails" },
  { id: "cost", label: "Cost" },
  { id: "audit", label: "Audit" },
];

/** Trust of a source at a moment: the "after" value of the latest change before it, else the starting trust. Trust only changes when a trade closes. */
function trustAt(sourceId: string | null, ts: string | null, sources: SourceView[], moves: TrustMove[]): number | null {
  if (!sourceId) return null;
  const s = sources.find((x) => x.id === sourceId);
  if (!s) return null;
  if (!ts) return s.trust;
  const mine = moves.filter((m) => m.sourceId === sourceId).sort((a, b) => a.ts.localeCompare(b.ts));
  let v = s.priorTrust;
  for (const m of mine) if (m.ts <= ts) v = m.trustAfter;
  return v;
}

function Head({ id, title, lede }: { id: string; title: string; lede?: string }) {
  return (
    <header className="sechead">
      <h2 id={`${id}-h`}>{title}</h2>
      {lede && <p className="sechead__lede">{lede}</p>}
    </header>
  );
}

async function KarthikBody() {
  const now = new Date();
  const db = await getData();
  const [v, cond] = await Promise.all([getKarthikView(db, now), currentConditions(db, now)]);
  const today = nyDate(now);
  const latestCost = v.cost[0];
  const hasTraded = v.trades.some((t) => t.entryAt != null);
  const match = brokerMatch(v.trades, v.live);

  const rows: AnyRow[] = [
    ...v.trades.map<AnyRow>((t) => ({ kind: "trade", trade: t, eventLabel: t.eventType ? EVENT_LABEL[t.eventType] ?? null : null, trustAtTime: trustAt(t.sourceId, t.entryAt ?? t.createdAt, v.sources, v.trustMoves), trustNow: v.sources.find((s) => s.id === t.sourceId)?.trust ?? null })),
    ...v.plans.flatMap((p) => p.skipped.map<AnyRow>((s, i) => ({ kind: "skipped", key: `s-${p.tradeDate}-${s.ticker}-${i}`, date: p.tradeDate, ticker: s.ticker, title: s.title, score: s.score, why: s.why }))),
  ];

  return (
    <>
      <section id="overview" className="section" aria-labelledby="overview-h">
        <Head id="overview" title="Overview" />
        <KarthikKpis
          initial={v.live}
          costLabel="Cost, latest day"
          costValue={latestCost ? <><CountUp value={latestCost.totalUsd} kind="usd4" duration={0.9} /> <span className="muted small">{fmtInr(latestCost.totalInr)}</span></> : <span className="muted">No calls yet</span>}
        />
        <div className="split">
          <div className="stack">
            <div className="card chart-card">
              <header className="card__head"><h3>Portfolio value over time</h3><span className="muted small">Hover, touch or use the arrow keys to read a point</span></header>
              <EquityCurve points={v.curve} baseline={START_EQUITY} baselineLabel="Start" height={320} />
            </div>
            <div className="card"><header className="card__head"><h3>Day by day</h3><span className="muted small">Change in portfolio value per trading day</span></header><DayStrip points={v.curve} baseline={START_EQUITY} today={today} /></div>
          </div>
          <div className="stack">
            <div className="card"><header className="card__head"><h3>Pace toward the target</h3></header><PaceMeter pace={v.pace} /></div>
            <div className="card"><header className="card__head"><h3>Sessions</h3></header><SessionCalendar pilotStart={v.pace.pilotStart} pilotEnd={v.pace.pilotEnd} today={today} trades={v.trades} plans={v.plans} /></div>
          </div>
        </div>
        <div className="split split--even">
          <div className="card"><header className="card__head"><h3>Where the money sits</h3><span className="muted small">Weight of each holding against the cap</span></header><AllocationCard initial={v.live} capPct={cond.params.maxPositionPct} /></div>
          <HealthPanel h={v.health} now={now} />
        </div>
        <RiskCard risk={v.risk} live={v.live} />
      </section>

      <section id="trades" className="section" aria-labelledby="trades-h">
        <Head id="trades" title="Trades" lede="Select any row to read the full reason, the sentence from the article, the source and how much we trusted it at the time." />
        {hasTraded && (
          <div className="card timeline-card">
            <header className="card__head"><h3>Trade timeline</h3><span className="muted small">From the day each trade was bought to the day it was sold</span></header>
            <TradeTimeline trades={v.trades} now={now} />
          </div>
        )}
        <TradesTable rows={rows} hasEverTraded={hasTraded} />
        <p className="muted small export"><a href="/api/export/trades" download>Download every trade as a spreadsheet (CSV)</a>, with the reason, news link, link check and the Alpaca order numbers to match against the broker&rsquo;s own records.</p>
      </section>

      <section id="plan" className="section" aria-labelledby="plan-h">
        <Head id="plan" title="Today's plan" lede="What the desk chose each morning, what it passed over, and on a quiet day, why it chose not to trade." />
        <PlansSection plans={v.plans} today={today} />
      </section>

      <section id="positions" className="section" aria-labelledby="positions-h">
        <Head id="positions" title="Positions" lede="Each ring counts the trading days left before the position must be sold." />
        {match.checked && (
          <p className={`matchchip ${match.problems.length ? "matchchip--warn" : "matchchip--ok"}`} role="status">
            <b>{match.problems.length ? "Records and broker differ" : "Records match Alpaca"}</b>
            {match.problems.length ? `: ${match.problems.join("; ")}.` : match.held === 0 ? ": nothing held, nothing recorded as open." : `: all ${match.held} position${match.held === 1 ? "" : "s"} held at the broker agree with our open trades, share for share.`}
          </p>
        )}
        <PositionsGrid initial={v.live} maxDays={cond.params.maxHoldTradingDays} hasTraded={hasTraded} />
      </section>

      <section id="sources" className="section" aria-labelledby="sources-h">
        <Head id="sources" title="Sources & learning" lede="Each news source starts from a trust level set in advance (a little higher for official filings) and moves with results. When a trade closes, the source behind it earns or loses trust, and the system gives its next headlines more or less weight." />
        <div className="grid grid--3">{v.sources.map((s) => <TrustGauge key={s.id} s={s} />)}</div>
        <h3 className="sub sub--space">Recent trust changes</h3>
        <TrustMoves moves={v.trustMoves} />
      </section>

      <section id="conditions" className="section" aria-labelledby="conditions-h">
        <Head id="conditions" title="Conditions" lede="Karthik's emailed changes become new versions of the rules. The 10% single-stock cap, the paper-only account and the no-borrowing rule cannot be changed by email." />
        <ConditionsSection items={v.conditions} />
      </section>

      <section id="emails" className="section" aria-labelledby="emails-h">
        <Head id="emails" title="Emails" lede="Reports sent, instructions received, and what was done with each." />
        <EmailsSection emails={v.emails} />
      </section>

      <section id="cost" className="section" aria-labelledby="cost-h">
        <Head id="cost" title="Cost of running the system" lede="Daily model usage, in dollars and rupees." />
        <CostSection cost={v.cost} />
      </section>

      <section id="audit" className="section" aria-labelledby="audit-h">
        <Head id="audit" title="Audit trail" lede="An append-only record of what the system did and why. Newest first." />
        <AuditSection audit={v.audit} />
      </section>
    </>
  );
}

export default function KarthikPage() {
  return (
    <div className="wrap page">
      <Reveal className="pagehead">
        <p className="eyebrow">For Karthik, investment head</p>
        <h1>The full picture</h1>
        <p className="lede">Every trade with its written reason and the news behind it, what the system costs to run, how the sources are earning trust, and every email and rule change on the record.</p>
      </Reveal>

      <SectionNav items={NAV} />

      <Suspense fallback={<section className="section" aria-label="Loading"><KarthikSkeleton /></section>}>
        <KarthikBody />
      </Suspense>
    </div>
  );
}
