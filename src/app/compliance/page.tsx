import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, CircleDashed, Eye } from "lucide-react";
import { Reveal } from "@/components/reveal";
import { getCompliance, type Verdict } from "@/lib/compliance";
import { getData } from "../_lib/data";
import { fmtNy } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Live checks against the brief", description: "Every rule in the pilot brief, checked against the live records right now." };

const LABEL: Record<Verdict, string> = { pass: "Holding", watch: "Look at this", pending: "Not yet tested" };
const ICON: Record<Verdict, typeof CheckCircle2> = { pass: CheckCircle2, watch: Eye, pending: CircleDashed };

export default async function CompliancePage() {
  const v = await getCompliance(await getData(), new Date());
  const total = v.rows.length;
  return (
    <div className="wrap page">
      <Reveal>
        <p className="eyebrow">Live checks</p>
        <h1>The brief, checked against the records right now</h1>
        <p className="lede">Each row is one rule from the pilot brief, computed from the live account and the trade records when this page loaded ({fmtNy(new Date(v.asOf))}). Nothing here is typed in by hand. A row says &ldquo;Not yet tested&rdquo; when the situation has not come up yet, for example before the first trade has been sold.</p>
        <p className="chk__summary" role="status">
          <b>{v.counts.pass} of {total}</b> holding &middot; {v.counts.watch} to look at &middot; {v.counts.pending} not yet tested. <Link href="/how">How each rule is enforced</Link>
        </p>
      </Reveal>
      <ul className="howlist chk">
        {v.rows.map((r, i) => {
          const Icon = ICON[r.verdict];
          return (
            <Reveal as="li" key={r.id} delay={Math.min(i, 8) * 0.03} className={`card how chk__row chk__row--${r.verdict}`}>
              <h2 className="how__rule"><Icon size={18} aria-hidden="true" /> {r.rule}</h2>
              <p className="chk__verdict"><span className={`badge ${r.verdict === "pass" ? "badge--gain" : r.verdict === "watch" ? "badge--warn" : "badge--mute"}`}>{LABEL[r.verdict]}</span></p>
              <p className="how__what">{r.evidence}</p>
              <p className="how__where"><span className="muted small">See it: </span>{r.href.startsWith("/api") ? <a href={r.href}>the record</a> : <Link href={r.href}>the record</Link>}</p>
            </Reveal>
          );
        })}
      </ul>
    </div>
  );
}
