import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Info } from "lucide-react";
import { DayStrip } from "@/components/day-strip";
import { EquityCurve } from "@/components/lazy-charts";
import { fmtDate, fmtSignedUsd, fmtUsd, tone } from "@/components/format";
import { FamilyHero } from "@/components/live-panels";
import { Reveal } from "@/components/reveal";
import { nyDate } from "@/lib/time";
import { getFamilyView, START_EQUITY } from "@/lib/views";
import { getData } from "../../_lib/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your family's share" };

export default async function FamilyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const now = new Date();
  const v = await getFamilyView(await getData(), token, now);
  if (!v) notFound();
  const share = v.family.sharePct / 100;
  const cashPct = v.live.equity > 0 ? (v.live.cash / v.live.equity) * 100 : 100;
  const holdings = [
    ...v.positions.map((p) => ({ key: p.ticker, name: p.ticker, sub: p.company, weight: p.weightPct, value: p.value })),
    { key: "cash", name: "Cash", sub: "Not invested right now", weight: cashPct, value: v.live.cash * share },
  ];

  return (
    <div className="wrap page page--calm">
      <Reveal><FamilyHero initial={v.live} sharePct={v.family.sharePct} familyName={v.family.name} /></Reveal>

      <Reveal delay={0.1} className="card chart-card chart-card--calm">
        <header className="card__head"><h2 className="h3">Your share over time</h2></header>
        <EquityCurve points={v.curve} baseline={START_EQUITY * share} baselineLabel="Start" subject="Your family's share" height={280} />
      </Reveal>

      <Reveal delay={0.12} className="card"><header className="card__head"><h2 className="h3">Day by day</h2><span className="muted small">Change in your share on each trading day</span></header><DayStrip points={v.curve} baseline={START_EQUITY * share} today={nyDate(now)} subject="Your family's share" /></Reveal>

      <section aria-labelledby="holds-h" className="section section--calm">
        <header className="sechead"><h2 id="holds-h">What the portfolio holds</h2><p className="sechead__lede">The whole practice portfolio, with your family&rsquo;s slice of each part.</p></header>
        <ul className="holds">
          {holdings.map((h, i) => (
            <Reveal as="li" key={h.key} delay={0.15 + i * 0.05} className="card hold">
              <div className="hold__name"><b className={h.key === "cash" ? "" : "tkr"}>{h.name}</b><span className="muted small">{h.sub ?? ""}</span></div>
              <div className="hold__bar" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(1.5, h.weight))}%` }} /></div>
              <div className="hold__nums"><span className="num">{h.weight.toFixed(1)}%</span><span className="num muted">{fmtUsd(h.value, 0)}</span></div>
            </Reveal>
          ))}
        </ul>
        {v.positions.length === 0 && <p className="muted small">At the moment the whole portfolio is in cash.</p>}
      </section>

      <section aria-labelledby="act-h" className="section section--calm">
        <header className="sechead"><h2 id="act-h">Recent activity</h2><p className="sechead__lede">In plain words. Amounts are your family&rsquo;s share.</p></header>
        {v.recent.length === 0 ? (
          <div className="empty"><p className="empty__title">The system has not traded yet</p><p>First orders are placed at the US open (9:30 AM New York). Each trade will be described here.</p></div>
        ) : (
          <ul className="activity activity--compact">
            {v.recent.map((r, i) => (
              <Reveal as="li" key={`${r.ticker}-${r.date}-${i}`} delay={0.2 + i * 0.04} className="card act act--row">
                <div><h3 className="act__title">{r.status === "closed" || r.status === "open" || r.status === "closing" ? r.summary : r.status === "planned" || r.status === "submitted" ? `${r.ticker}: planned for the open` : `We looked at ${r.ticker} but did not buy it`}</h3><p className="act__meta">{fmtDate(r.date)}</p></div>
                {r.pnl != null && <p className={`act__amt num tone-${tone(r.pnl)}`}>{fmtSignedUsd(r.pnl)}</p>}
              </Reveal>
            ))}
          </ul>
        )}
      </section>

      <aside className="note" aria-label="About these figures">
        <Info size={18} aria-hidden="true" />
        <p>{v.note}</p>
      </aside>
    </div>
  );
}
