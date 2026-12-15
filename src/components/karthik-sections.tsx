import type { ConditionsView, CostDay, EmailView, HealthView, LiveState, PlanView, RiskView } from "@/lib/views";
import { fmtDate, fmtDateTime, fmtDayLong, fmtInr, fmtInt, fmtUsd } from "./format";

const cap = (v: string): string => v.charAt(0).toUpperCase() + v.slice(1);

const ago = (iso: string | null, now: Date): string => {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  if (s < 90) return `${s}s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

export function HealthPanel({ h, now }: { h: HealthView; now: Date }) {
  const started = h.lastTickAt != null;
  const ok = h.alerts.length === 0 && (h.sourcesTotal === 0 || h.sourcesOk > 0);
  const [cls, label] = !started && h.alerts.length === 0 ? ["badge--mute", "Waiting for the first run"] : ok ? ["badge--gain", "All good"] : ["badge--loss", "Needs attention"];
  return (
    <div className="card health">
      <header className="card__head"><h3>System health</h3><span className={`badge ${cls}`}>{label}</span></header>
      <dl className="facts facts--tight">
        <div><dt>Scheduler last ran</dt><dd>{h.lastTickAt ? ago(h.lastTickAt, now) : "Not yet"}</dd></div>
        <div><dt>News last read</dt><dd>{ago(h.lastIngestAt, now)}</dd></div>
        <div><dt>Last email report</dt><dd>{h.lastReportAt ? fmtDateTime(h.lastReportAt) : "Not yet"}</dd></div>
        <div><dt>News sources</dt><dd className="num">{h.sourcesOk} of {h.sourcesTotal} reachable</dd></div>
      </dl>
      {h.alerts.length > 0 ? <ul className="alerts">{h.alerts.map((a) => <li key={a}>{a}</li>)}</ul> : <p className="muted small">No alerts. <a href="/api/health">Open the raw health report</a>.</p>}
    </div>
  );
}

function PlanBody({ p, isToday }: { p: PlanView; isToday: boolean }) {
  return (
    <>
      {p.quiet && (
        <div className="callout callout--quiet" role="note">
          <p className="callout__title">{isToday ? "Why we did not trade today" : `Why we did not trade on ${fmtDayLong(p.tradeDate)}`}</p>
          <p>{p.quietReason ?? "No headline cleared the minimum score, so the cash stayed in cash. Not trading is a valid result."}</p>
        </div>
      )}
      {p.chosen.length > 0 && (
        <>
          <h4 className="sub">Chosen ({p.chosen.length})</h4>
          <ul className="plan__list">
            {p.chosen.map((c) => (
              <li key={c.ticker}><b className="tkr">{c.ticker}</b><span className="muted">score <span className="num">{c.score.toFixed(2)}</span></span><span className="num">{c.qty} shares &middot; {fmtUsd(c.notional, 0)}</span></li>
            ))}
          </ul>
        </>
      )}
      {p.skipped.length > 0 && (
        <>
          <h4 className="sub">Looked at, not taken ({p.skipped.length})</h4>
          <ul className="plan__skips">
            {p.skipped.map((s, i) => (
              <li key={`${s.ticker}-${i}`}><b className="tkr">{s.ticker}</b><span className="plan__title">{s.title}</span><span className="plan__why">{s.why} <span className="num muted">(score {s.score.toFixed(2)})</span></span></li>
            ))}
          </ul>
        </>
      )}
      {!p.quiet && p.chosen.length === 0 && p.skipped.length === 0 && <p className="muted">Nothing was chosen or passed over for this day.</p>}
    </>
  );
}

export function PlansSection({ plans, today }: { plans: PlanView[]; today: string }) {
  if (plans.length === 0) {
    return <div className="empty"><p className="empty__title">No plan has been made yet</p><p>The desk makes its plan each trading morning after reading the overnight news. On a day when nothing is good enough, the plan says so and explains why.</p></div>;
  }
  const [latest, ...older] = plans;
  const latestIsToday = latest.tradeDate === today;
  return (
    <div className="plan">
      {!latestIsToday && <p className="muted small">No plan has been made for today ({fmtDayLong(today)}) yet. The most recent plan is shown.</p>}
      <article className="card plan__card">
        <header className="card__head">
          <h3>{latestIsToday ? "Today" : "Latest plan"}: {fmtDayLong(latest.tradeDate)}</h3>
          <span className={`badge ${latest.quiet ? "badge--brass" : "badge--gain"}`}>{latest.quiet ? "Quiet day" : cap(latest.status)}</span>
        </header>
        {latest.summary && <p className="plan__summary">{latest.summary}</p>}
        <PlanBody p={latest} isToday={latestIsToday} />
        <p className="muted small">{latest.reportSentAt ? `Daily report emailed ${fmtDateTime(latest.reportSentAt)}.` : "The daily report email has not gone out yet."}</p>
      </article>
      {older.length > 0 && (
        <div className="plan__older">
          <h3 className="sub">Earlier days</h3>
          {older.map((p) => (
            <details key={p.tradeDate} className="fold">
              <summary><span>{fmtDayLong(p.tradeDate)}</span><span className={`badge ${p.quiet ? "badge--brass" : "badge--mute"}`}>{p.quiet ? "Quiet day, no trades" : `${p.chosen.length} chosen`}</span><span className="fold__sum">{p.summary ?? ""}</span></summary>
              <div className="fold__body"><PlanBody p={p} isToday={false} /></div>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

export function EmailsSection({ emails }: { emails: EmailView[] }) {
  if (emails.length === 0) return <div className="empty"><p className="empty__title">No emails yet</p><p>Each morning and evening report, every email from Karthik and every reply the system sends is logged here. Emails from any other address are recorded and ignored.</p></div>;
  return (
    <ul className="emails">
      {emails.map((e) => (
        <li key={e.id} className="email card">
          <div className="email__top">
            <span className={`badge ${e.direction === "in" ? "badge--brass" : "badge--mute"}`}>{e.direction === "in" ? "Received" : "Sent"}</span>
            <span className="badge badge--mute">{cap(e.kind.replace(/_/g, " "))}</span>
            {e.direction === "in" && e.authorized != null && <span className={`badge ${e.authorized ? "badge--gain" : "badge--loss"}`}>{e.authorized ? "Authorised sender" : "Not authorised: ignored"}</span>}
            {e.intent && <span className="badge badge--mute">{cap(e.intent.replace(/_/g, " "))}</span>}
            <span className="badge badge--mute">{cap(e.status)}</span>
            <time className="email__time muted">{fmtDateTime(e.ts)}</time>
          </div>
          <p className="email__subject">{e.subject ?? "(no subject)"}</p>
          <p className="email__addr muted">{e.direction === "in" ? `From ${e.from ?? "unknown"}` : `To ${e.to ?? "unknown"}`}</p>
          {e.note && <p className="email__note">{e.note}</p>}
          {e.body && <details className="email__body"><summary>Read the whole message</summary><pre className="email__full">{e.body}</pre></details>}
        </li>
      ))}
    </ul>
  );
}

export function ConditionsSection({ items }: { items: ConditionsView[] }) {
  if (items.length === 0) return <div className="empty"><p className="empty__title">No conditions recorded</p></div>;
  return (
    <ol className="timeline">
      {items.map((c, i) => (
        <li key={c.version} className={`timeline__item ${i === 0 ? "is-current" : ""}`}>
          <span className="timeline__node" aria-hidden="true" />
          <div className="card timeline__card">
            <header className="card__head">
              <h3>Version {c.version}</h3>
              {i === 0 && <span className="badge badge--gain">In force</span>}
              <span className="badge badge--mute">{c.source === "email" ? "From Karthik's email" : c.source === "initial" ? "Starting rules" : c.source}</span>
              <time className="muted small">from {fmtDateTime(c.effectiveFrom)}</time>
            </header>
            <p className="timeline__sum">{c.summary}</p>
            <details className="fold fold--plain"><summary>The full rules in this version</summary><ul className="bullets">{c.lines.map((l) => <li key={l}>{l}</li>)}</ul></details>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function CostSection({ cost }: { cost: CostDay[] }) {
  const tot = cost.reduce((a, d) => ({ calls: a.calls + d.llmCalls, tin: a.tin + d.tokensIn, tout: a.tout + d.tokensOut, usd: a.usd + d.totalUsd, inr: a.inr + d.totalInr }), { calls: 0, tin: 0, tout: 0, usd: 0, inr: 0 });
  return (
    <div>
      {cost.length === 0 ? (
        <div className="empty"><p className="empty__title">No model calls yet</p><p>Every call to the language model is counted here with its tokens and estimated cost, day by day.</p></div>
      ) : (
        <table className="tbl cost">
          <caption className="sr-only">Daily cost of running the system</caption>
          <thead><tr><th scope="col">Day</th><th scope="col" className="r">LLM calls</th><th scope="col" className="r">Tokens in</th><th scope="col" className="r">Tokens out</th><th scope="col" className="r">LLM cost (est.)</th><th scope="col" className="r">Data and hosting</th><th scope="col" className="r">Total (USD)</th><th scope="col" className="r">Total (INR)</th></tr></thead>
          <tbody>
            {cost.map((d) => (
              <tr key={d.date}>
                <th scope="row" data-label="Day">{fmtDate(d.date)}</th>
                <td data-label="LLM calls" className="r num">{fmtInt(d.llmCalls)}</td>
                <td data-label="Tokens in" className="r num">{fmtInt(d.tokensIn)}</td>
                <td data-label="Tokens out" className="r num">{fmtInt(d.tokensOut)}</td>
                <td data-label="LLM cost (est.)" className="r num">{fmtUsd(d.llmUsd, 4)}</td>
                <td data-label="Data and hosting" className="r num">{fmtUsd(d.dataUsd + d.hostingUsd, 2)}</td>
                <td data-label="Total (USD)" className="r num">{fmtUsd(d.totalUsd, 4)}</td>
                <td data-label="Total (INR)" className="r num">{fmtInr(d.totalInr)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" data-label="Day">Total, {cost.length} day{cost.length === 1 ? "" : "s"}</th>
              <td data-label="LLM calls" className="r num">{fmtInt(tot.calls)}</td>
              <td data-label="Tokens in" className="r num">{fmtInt(tot.tin)}</td>
              <td data-label="Tokens out" className="r num">{fmtInt(tot.tout)}</td>
              <td data-label="LLM cost (est.)" className="r num">{fmtUsd(tot.usd, 4)}</td>
              <td data-label="Data and hosting" className="r num">{fmtUsd(0, 2)}</td>
              <td data-label="Total (USD)" className="r num">{fmtUsd(tot.usd, 4)}</td>
              <td data-label="Total (INR)" className="r num">{fmtInr(tot.inr)}</td>
            </tr>
          </tfoot>
        </table>
      )}
      <p className="footnote">LLM cost is an estimate at list prices; data feeds and hosting run on free tiers ($0).</p>
    </div>
  );
}

const AUDIT_LABEL: Record<string, string> = { ingest: "News fetched", reader: "News read", plan: "Plan", order: "Order", fill: "Bought", execute: "Open", close: "Sold", conditions: "Rules", email: "Email", slow: "Slow step", error: "Problem", learn: "Learning", report: "Report", health: "Health" };

export function AuditSection({ audit }: { audit: { ts: string; kind: string; message: string }[] }) {
  if (audit.length === 0) return <div className="empty"><p className="empty__title">The audit trail is empty</p><p>Every order, fill, exit, email and rule change is written here the moment it happens.</p></div>;
  return (
    <div className="audit" tabIndex={0} role="region" aria-label="Audit trail, newest first. Scrollable.">
      <ol>
        {audit.map((a, i) => (
          <li key={`${a.ts}-${i}`}>
            <time className="audit__time num">{fmtDateTime(a.ts)}</time>
            <span className={`audit__kind audit__kind--${a.kind}`}>{AUDIT_LABEL[a.kind] ?? a.kind}</span>
            <span className="audit__msg">{a.message}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}


const signedPct = (v: number): string => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;

/** How much could be lost, where the money sits by sector, and how the portfolio compares with simply holding the S&P 500. */
export function RiskCard({ risk, live }: { risk: RiskView; live: LiveState }) {
  const spy = live.spyPct;
  const diff = spy != null ? live.totalPnlPct - spy : null;
  return (
    <div className="card riskcard">
      <header className="card__head"><h3>Risk at a glance</h3><span className="muted small">Computed from the live positions</span></header>
      {risk.positions === 0 ? (
        <p className="muted">Nothing is held, so nothing is at risk right now.</p>
      ) : (
        <dl className="riskgrid">
          <div><dt>If every stop were hit</dt><dd className="num">{fmtUsd(risk.worstCaseUsd, 0)} <small>({risk.worstCasePct.toFixed(2)}% of the account)</small></dd></div>
          <div><dt>Stops working at Alpaca</dt><dd className="num">{risk.stopsWorking} of {risk.positions}</dd></div>
          <div><dt>Invested / cash</dt><dd className="num">{risk.investedPct.toFixed(0)}% / {risk.cashPct.toFixed(0)}%</dd></div>
          <div><dt>Largest holding</dt><dd className="num">{risk.largestTicker ?? "n/a"} {risk.largestPct.toFixed(1)}%</dd></div>
        </dl>
      )}
      {risk.bySector.length > 0 && (
        <div className="sectorbars" role="img" aria-label={`Share of the portfolio by sector: ${risk.bySector.map((s) => `${s.sector} ${s.pct.toFixed(1)}%`).join(", ")}`}>
          {risk.bySector.map((s) => (
            <div key={s.sector} className="sectorbar"><span className="sectorbar__name">{s.sector}</span><span className="sectorbar__track"><span style={{ width: `${Math.min(100, s.pct * 2.5)}%` }} /></span><span className="num sectorbar__pct">{s.pct.toFixed(1)}%</span></div>
          ))}
        </div>
      )}
      <p className="riskcard__bench">
        {spy == null ? "The S&P 500 comparison appears once its starting level is recorded." : <>Since the close before the pilot began: portfolio <b className="num">{signedPct(live.totalPnlPct)}</b>, S&amp;P 500 (SPY) <b className="num">{signedPct(spy)}</b>, a difference of <b className="num">{signedPct(diff as number)}</b> points. Only a fraction of the account is invested, so this is a comparison, not a fair race.</>}
      </p>
    </div>
  );
}
