import type { Metadata } from "next";
import Link from "next/link";
import { Reveal } from "@/components/reveal";

export const metadata: Metadata = { title: "How the system decides", description: "Each rule in the pilot brief, what the system does about it, and where to see it." };

interface Rule { rule: string; what: string; where: string; href?: string }

const RULES: Rule[] = [
  { rule: "Runs entirely on its own", what: "A server-side clock wakes the system every minute (and a backup every five). Every step is safe to repeat, and anything missed is caught up on the next wake.", where: "System health", href: "/api/health" },
  { rule: "Every position is opened for a specific news event", what: "A trade needs a headline (and the feed's own summary) that names the company, the exact headline text as the quote, and a link that is opened and checked before the trade is planned. The model never writes a link. If a publisher refuses automated checks, another article about the same event must open, otherwise the idea waits.", where: "Karthik, trades: open any row", href: "/karthik#trades" },
  { rule: "Sold within 3 trading days", what: "The day of purchase is day one, so the last allowed day is two trading days later. A protective stop is placed at the broker as soon as the buy fills (and placed again every minute if that first attempt fails), the position is watched every minute, and anything left is sold from 3:40 PM New York on the last day.", where: "Karthik, trades: the must-be-sold-by date", href: "/karthik#trades" },
  { rule: "No single stock above 10%", what: "New positions start near 4.5% and are sized counting what is already held. Live figures are re-checked at the open, and a position that drifts over the cap is trimmed.", where: "Karthik, positions", href: "/karthik#positions" },
  { rule: "Never runs out of cash", what: "Orders are sized from cash, not borrowing power, and a cash reserve (15% at the start) is kept back.", where: "Home, the rules strip", href: "/#rules" },
  { rule: "At least 20 completed trades, but no trade without a good reason", what: "The minimum score eases only slightly when behind pace. A trade still needs a verified link and a checkable quote, so the target may be missed rather than met with weak trades. Weak ideas are listed as withdrawn, with the reason.", where: "Karthik, overview (pace) and trades (withdrawn)", href: "/karthik#trades" },
  { rule: "A written reason anyone can check", what: "The reason is built from stored facts: the publisher, the time, the headline, the score and how it was made up, the link and what happened when the link was opened. When the order fills, the real fill price, share count, stop and target are added to the same text.", where: "Karthik, trades: Why we bought and Link check", href: "/karthik#trades" },
  { rule: "Picks its own sources and learns", what: "Each news source has a trust score that moves with the results of its closed trades: a loss lowers it, a win raises it, and the score of the next idea from that source follows.", where: "Karthik, sources and learning", href: "/karthik#sources" },
  { rule: "Karthik can change conditions by email", what: "The email is read into a specific set of changes, kept within safe limits, saved as a new numbered version with its start time, and confirmed by a reply that says exactly what changed and what did not.", where: "Karthik, conditions and emails", href: "/karthik#conditions" },
  { rule: "Other emails may arrive", what: "Only the committee address is obeyed; mail from anyone else, or mail that fails the sender checks, is listed in the next report and not acted on. When the committee address sends a mix of genuine and out-of-bounds requests, the genuine part is carried out and the rest is refused and listed. Automatic replies and our own mail are never answered.", where: "Karthik, emails", href: "/karthik#emails" },
  { rule: "A daily report before the US open, even on a quiet day", what: "Built at 7:30 AM New York and sent at 8:15 AM (6:45 PM India), with the plan, the reasons, anything withdrawn, the pace, and the day's cost. It goes only to the committee address.", where: "Karthik, emails", href: "/karthik#emails" },
  { rule: "Three dashboards", what: "Karthik sees every trade, its reason and the daily running cost. Each family sees its own share in plain words. Mr Anand sees the overall summary.", where: "Home", href: "/" },
  { rule: "Paper account only", what: "The trading address is checked on every request, and only Alpaca's paper address is allowed.", where: "System health", href: "/api/health" },
];

const SAFEGUARDS = [
  "No more than two open or planned trades on the same kind of news in the same sector, and no more than three analyst upgrades open at once, because several upgrades are one idea counted again and again.",
  "A headline that only repeats earlier guidance, where the company is the buyer rather than the target, or that reads as a rejection, refusal, miss or delay, is refused.",
  "Some publishers refuse automated checks, and a few put the article behind a members' login even though the page opens. An idea that rests only on such a link is left out unless another article about the same event opens normally.",
  "At 9:20 AM New York time, before the open, every planned buy is checked again (headline, company and link). Anything that no longer holds up is withdrawn with a reason and the committee is told by email.",
  "If the rules change by email after the morning plan (for example an avoided sector or a higher minimum score), the buys at the open follow the new rules.",
  "Text inside news or emails that tries to give the system instructions is removed before it is read, and never obeyed.",
];

export default function HowPage() {
  return (
    <div className="wrap page">
      <Reveal>
        <p className="eyebrow">How it decides</p>
        <h1>Every rule, and where to see it</h1>
        <p className="lede">The pilot brief set the rules. This page lists each one, what the system does about it, and the place on these dashboards where you can check it yourself. For the same rules computed from the live records right now, open the <a href="/compliance">live checks</a>.</p>
      </Reveal>

      <section aria-labelledby="rules-h" className="section">
        <header className="sechead"><h2 id="rules-h">The brief, rule by rule</h2></header>
        <ul className="howlist">
          {RULES.map((r, i) => (
            <Reveal as="li" key={r.rule} delay={Math.min(i, 8) * 0.03} className="card how">
              <h3 className="how__rule">{r.rule}</h3>
              <p className="how__what">{r.what}</p>
              <p className="how__where"><span className="muted small">See it: </span>{r.href ? (r.href.startsWith("/api") ? <a href={r.href}>{r.where}</a> : <Link href={r.href}>{r.where}</Link>) : r.where}</p>
            </Reveal>
          ))}
        </ul>
      </section>

      <section aria-labelledby="safe-h" className="section">
        <header className="sechead"><h2 id="safe-h">Extra safeguards</h2></header>
        <ul className="plainlist">{SAFEGUARDS.map((s) => <li key={s}>{s}</li>)}</ul>
      </section>

      <section aria-labelledby="honest-h" className="section">
        <header className="sechead"><h2 id="honest-h">What we do not promise</h2></header>
        <p>The pilot may finish with fewer than 20 completed trades if the news does not offer enough clear, checkable ideas. We would rather say so than fill the count with weak trades. Prices move, so a trade can lose money: the stop is set about 3.5% below the fill, but a price that gaps past it can lose more, and the whole account is practice money. On the first morning the builder reviewed the plan by hand and withdrew six weak ideas before the open; each shows as withdrawn with its reason, and a correction was emailed to the committee. Several safeguards on this page were added during that first day, so the eight positions opened that day pre-date them: four are analyst upgrades (the limit is now three at once), and five rest on a MarketScreener link whose full article needs a free login (the rule now requires a link a script can open, or another article that does). Each of those trades says so in its own link check.</p>
      </section>
    </div>
  );
}
