import Link from "next/link";
import { ArrowRight, Ban, Briefcase, Crown, Landmark, LineChart, Mail, Newspaper, Scale, ShieldCheck, Users, Wallet } from "lucide-react";
import { PortfolioHeadline } from "@/components/live-panels";
import { Reveal } from "@/components/reveal";
import { currentConditions } from "@/lib/store";
import { INITIAL_CONDITIONS } from "@/lib/strategy/conditions";
import { getCurve, getFamilyDirectory, getLive, type LiveState } from "@/lib/views";
import { getData } from "./_lib/data";

export const dynamic = "force-dynamic";

const STEPS = [
  { icon: Newspaper, title: "Read the news", text: "Public wires and regulator filings, checked every few minutes." },
  { icon: Scale, title: "Decide with strict rules", text: "Every idea is scored, and most are turned down." },
  { icon: LineChart, title: "Trade the paper account", text: "A $100,000 practice account at Alpaca. No real money." },
  { icon: Mail, title: "Explain by email", text: "Each trade comes with its reason and a link to the news." },
];

export default async function Home() {
  let live: LiveState | null = null;
  let curve: number[] = [];
  let familyToken: string | null = null;
  let maxPos = INITIAL_CONDITIONS.maxPositionPct, maxHold = INITIAL_CONDITIONS.maxHoldTradingDays, reserve = INITIAL_CONDITIONS.cashReservePct, version = 1;
  try {
    const db = await getData();
    const [l, c, fams, cond] = await Promise.all([getLive(db), getCurve(db), getFamilyDirectory(db), currentConditions(db)]);
    live = l;
    curve = c.slice(-60).map((p) => p.equity);
    familyToken = fams[0]?.token ?? null;
    maxPos = cond.params.maxPositionPct; maxHold = cond.params.maxHoldTradingDays; reserve = cond.params.cashReservePct; version = cond.version;
  } catch {
    // The landing page must always load; figures simply stay hidden when the records cannot be read.
  }

  const roles = [
    { href: "/karthik", icon: Briefcase, kicker: "Investment head", title: "Karthik", text: "Every trade with its reason and news link, the cost of running the system, source trust, emails and the full audit trail.", cta: "Open the full picture" },
    { href: familyToken ? `/family/${familyToken}` : "/family", icon: Users, kicker: "Family point of contact", title: "Family view (representative)", text: "One family's share of the portfolio: its value, gain or loss, what is held and what happened recently, in plain words.", cta: "See a family page" },
    { href: "/anand", icon: Crown, kicker: "Owner", title: "Mr Anand", text: "A calm summary: how much the portfolio is up or down, the curve, the win rate and the latest activity.", cta: "Open the summary" },
  ];

  return (
    <div className="wrap page home">
      <section className="hero" aria-labelledby="hero-h">
        <Reveal>
          <p className="eyebrow eyebrow--brass"><Landmark size={14} aria-hidden="true" /> Anchorline Capital &middot; Coimbatore &middot; Pilot</p>
          <h1 id="hero-h" className="hero__title">An AI trading desk that shows its <em>working</em>.</h1>
          <p className="hero__lede">It reads public news, trades a $100,000 practice account within strict rules, and explains every decision. Built for a family office managing money for 14 families.</p>
        </Reveal>
        <Reveal delay={0.12} className="card hero__card"><PortfolioHeadline initial={live} curveValues={curve} /></Reveal>
      </section>

      <section aria-labelledby="roles-h" className="section">
        <h2 id="roles-h" className="sr-only">Choose a view</h2>
        <ul className="grid grid--3 roles">
          {roles.map((r, i) => (
            <Reveal as="li" key={r.title} delay={0.15 + i * 0.08}>
              <Link href={r.href} className="card role">
                <span className="role__icon"><r.icon size={20} strokeWidth={1.6} aria-hidden="true" /></span>
                <span className="role__kicker">{r.kicker}</span>
                <span className="role__title">{r.title}</span>
                <span className="role__text">{r.text}</span>
                <span className="role__cta">{r.cta} <ArrowRight size={16} aria-hidden="true" /></span>
              </Link>
            </Reveal>
          ))}
        </ul>
      </section>

      <section aria-labelledby="how-h" className="section">
        <header className="sechead"><h2 id="how-h">How it works</h2></header>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <Reveal as="li" key={s.title} delay={0.2 + i * 0.07} className="step">
              <span className="step__n num">{i + 1}</span>
              <s.icon size={20} strokeWidth={1.6} aria-hidden="true" className="step__icon" />
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </Reveal>
          ))}
        </ol>
      </section>

      <section aria-labelledby="rules-h" className="section">
        <header className="sechead"><h2 id="rules-h">Rules in force</h2><p className="sechead__lede">{version > 1 ? `Conditions version ${version}, updated by email. ` : ""}These limits are enforced in code on every order.</p></header>
        <ul className="rules">
          <li className="card rule"><ShieldCheck size={20} strokeWidth={1.6} aria-hidden="true" /><div><b className="num">{maxPos}%</b><span>cap on any single stock</span></div></li>
          <li className="card rule"><Scale size={20} strokeWidth={1.6} aria-hidden="true" /><div><b className="num">{maxHold} trading days</b><span>the longest any position is held</span></div></li>
          <li className="card rule"><Wallet size={20} strokeWidth={1.6} aria-hidden="true" /><div><b>Never out of cash</b><span>at least {reserve}% kept back, no borrowing</span></div></li>
          <li className="card rule"><Ban size={20} strokeWidth={1.6} aria-hidden="true" /><div><b>Paper account only</b><span>no real money, ever</span></div></li>
        </ul>
      </section>
    </div>
  );
}
