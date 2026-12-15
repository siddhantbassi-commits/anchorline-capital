import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, Ban, Briefcase, Crown, Landmark, LineChart, Mail, Newspaper, Scale, ShieldCheck, Users, Wallet } from "lucide-react";
import { PortfolioHeadline } from "@/components/live-panels";
import { Reveal } from "@/components/reveal";
import { HomeHeadlineSkeleton } from "@/components/skeletons";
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

interface HomeData { live: LiveState | null; curve: number[]; familyToken: string | null; maxPos: number; maxHold: number; reserve: number; version: number; source: string }

/** The same four reads the page always made, started once and shared by every part that needs them. Never rejects: the landing page must always load. */
async function loadHome(): Promise<HomeData> {
  const d: HomeData = { live: null, curve: [], familyToken: null, maxPos: INITIAL_CONDITIONS.maxPositionPct, maxHold: INITIAL_CONDITIONS.maxHoldTradingDays, reserve: INITIAL_CONDITIONS.cashReservePct, version: 1, source: "initial" };
  try {
    const db = await getData();
    const [l, c, fams, cond] = await Promise.all([getLive(db), getCurve(db), getFamilyDirectory(db), currentConditions(db)]);
    d.live = l;
    d.curve = c.slice(-60).map((p) => p.equity);
    d.familyToken = fams[0]?.token ?? null;
    d.maxPos = cond.params.maxPositionPct; d.maxHold = cond.params.maxHoldTradingDays; d.reserve = cond.params.cashReservePct; d.version = cond.version; d.source = cond.source;
  } catch {
    // Figures simply stay hidden when the records cannot be read.
  }
  return d;
}

function Roles({ familyHref }: { familyHref: string }) {
  const roles = [
    { href: "/karthik", icon: Briefcase, kicker: "Investment head", title: "Karthik", text: "Every trade with its reason and news link, the cost of running the system, source trust, emails and the full audit trail.", cta: "Open the full picture" },
    { href: familyHref, icon: Users, kicker: "Family point of contact", title: "Family view (representative)", text: "One family's share of the portfolio: its value, gain or loss, what is held and what happened recently, in plain words.", cta: "See a family page" },
    { href: "/anand", icon: Crown, kicker: "Owner", title: "Mr Anand", text: "A calm summary: how much the portfolio is up or down, the curve, the win rate and the latest activity.", cta: "Open the summary" },
  ];
  return (
    <ul className="grid grid--3 roles">
      {roles.map((r) => (
        <li key={r.title}>
          <Link href={r.href} className="card role">
            <span className="role__icon"><r.icon size={20} strokeWidth={1.6} aria-hidden="true" /></span>
            <span className="role__kicker">{r.kicker}</span>
            <span className="role__title">{r.title}</span>
            <span className="role__text">{r.text}</span>
            <span className="role__cta">{r.cta} <ArrowRight size={16} aria-hidden="true" /></span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function HeadlineData({ p }: { p: Promise<HomeData> }) {
  const d = await p;
  return <PortfolioHeadline initial={d.live} curveValues={d.curve} />;
}
async function RolesData({ p }: { p: Promise<HomeData> }) {
  const d = await p;
  return <Roles familyHref={d.familyToken ? `/family/${d.familyToken}` : "/family"} />;
}
async function RulesData({ p }: { p: Promise<HomeData> }) {
  const { maxPos, maxHold, reserve, version, source } = await p;
  return (
    <>
      <p className="sechead__lede">{version > 1 ? `Conditions version ${version}, ${source === "email" ? "updated by email" : "updated by the builder at the owner's request"}. ` : ""}These limits are enforced in code on every order.</p>
      <ul className="rules">
        <li className="card rule"><ShieldCheck size={20} strokeWidth={1.6} aria-hidden="true" /><div><b className="num">{maxPos}%</b><span>cap on any single stock</span></div></li>
        <li className="card rule"><Scale size={20} strokeWidth={1.6} aria-hidden="true" /><div><b className="num">{maxHold} trading days</b><span>the longest any position is held</span></div></li>
        <li className="card rule"><Wallet size={20} strokeWidth={1.6} aria-hidden="true" /><div><b>Never out of cash</b><span>at least {reserve}% kept back, no borrowing</span></div></li>
        <li className="card rule"><Ban size={20} strokeWidth={1.6} aria-hidden="true" /><div><b>Paper account only</b><span>no real money, ever</span></div></li>
      </ul>
    </>
  );
}

export default function Home() {
  // Started here without awaiting: the page shell streams out at once and each figure fills in as the records arrive.
  const data = loadHome();

  return (
    <div className="wrap page home">
      <section className="hero" aria-labelledby="hero-h">
        <Reveal>
          <p className="eyebrow eyebrow--brass"><Landmark size={14} aria-hidden="true" /> Anchorline Capital &middot; Coimbatore &middot; Pilot</p>
          <h1 id="hero-h" className="hero__title">An AI trading desk that shows its <em>working</em>.</h1>
          <p className="hero__lede">It reads public news, trades a $100,000 practice account within strict rules, and explains every decision. Built for a family office managing money for 14 families.</p>
        </Reveal>
        <Reveal delay={0.12} className="card hero__card"><Suspense fallback={<HomeHeadlineSkeleton />}><HeadlineData p={data} /></Suspense></Reveal>
      </section>

      <section aria-labelledby="roles-h" className="section">
        <h2 id="roles-h" className="sr-only">Choose a view</h2>
        <Reveal delay={0.15}>
          <Suspense fallback={<Roles familyHref="/family" />}>
            <RolesData p={data} />
          </Suspense>
        </Reveal>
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

      <section id="rules" aria-labelledby="rules-h" className="section">
        <header className="sechead"><h2 id="rules-h">Rules in force</h2></header>
        <Suspense fallback={<div className="rules" aria-hidden="true">{Array.from({ length: 4 }, (_, i) => <div key={i} className="card rule skelcard" />)}</div>}>
          <RulesData p={data} />
        </Suspense>
      </section>
    </div>
  );
}
