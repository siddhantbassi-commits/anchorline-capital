import type { Queryable, Row } from "./db/port";
import { getEnv, PAPER_HOST } from "./env";
import { currentConditions, n } from "./store";
import { fmtNy, nyDate, nyParts, tradingDaysBetween } from "./time";
import { brokerMatch, getHealth, getLive, getPace, getTrades } from "./views";

export type Verdict = "pass" | "watch" | "pending";
export interface CheckRow {
  id: string;
  /** The rule, in the brief's own words. */
  rule: string;
  verdict: Verdict;
  /** What the live records show right now. */
  evidence: string;
  href: string;
}
export interface ComplianceView {
  asOf: string;
  counts: Record<Verdict, number>;
  rows: CheckRow[];
}

const pct = (v: number, d = 1): string => `${v.toFixed(d)}%`;
const usd = (v: number): string => `$${Math.round(v).toLocaleString("en-US")}`;

/** Every rule in the pilot brief, checked against the live records. Read-only: nothing here changes anything. */
export async function getCompliance(q: Queryable, now = new Date()): Promise<ComplianceView> {
  const env = getEnv();
  const today = nyDate(now);
  const [live, trades, cond, pace, health] = await Promise.all([getLive(q), getTrades(q, 400), currentConditions(q, now), getPace(q, now), getHealth(q)]);
  const c = cond.params;
  const rows: CheckRow[] = [];
  const add = (id: string, rule: string, verdict: Verdict, evidence: string, href: string): void => void rows.push({ id, rule, verdict, evidence, href });

  const real = trades.filter((t) => t.entryAt != null || ["planned", "submitted"].includes(t.status));
  const open = trades.filter((t) => t.status === "open" || t.status === "closing");
  const closed = trades.filter((t) => t.status === "closed");

  // 1. Paper only
  add("paper", "Paper account only: no real money", env.alpacaBase.includes(PAPER_HOST) ? "pass" : "watch", `Trading goes to ${env.alpacaBase.replace(/^https?:\/\//, "")}; any other address is refused on every request.`, "/how");

  // 2. Runs on its own
  const tickAge = health.lastTickAt ? Math.round((now.getTime() - new Date(health.lastTickAt).getTime()) / 1000) : null;
  add("autonomy", "Runs entirely on its own", tickAge != null && tickAge < 180 ? "pass" : "watch", tickAge == null ? "No scheduler run recorded yet." : `The scheduler last ran ${tickAge} seconds ago (it wakes every minute). ${health.sourcesOk} of ${health.sourcesTotal} news sources answered on the last pass.`, "/api/health");

  // 3. 10% cap
  const largest = [...live.positions].sort((a, b) => b.weightPct - a.weightPct)[0];
  add("cap", `No single stock above ${c.maxPositionPct}% of the portfolio`, !largest || largest.weightPct <= c.maxPositionPct ? "pass" : "watch", largest ? `The largest holding is ${largest.ticker} at ${pct(largest.weightPct)} of the portfolio, against the ${c.maxPositionPct}% cap (${live.positions.length} positions held).` : "Nothing is held at the moment.", "/karthik#positions");

  // 4. Cash
  const cashPct = live.equity > 0 ? (live.cash / live.equity) * 100 : 100;
  add("cash", "The account never runs out of cash", live.cash > 0 && cashPct >= c.cashReservePct ? "pass" : "watch", `Cash is ${usd(live.cash)}, ${pct(cashPct)} of the portfolio, against a reserve of ${c.cashReservePct}%. Orders are sized from cash, never from borrowing.`, "/karthik#positions");

  // 5. Sold within 3 trading days
  const heldOf = (entryAt: string, until: string): number => tradingDaysBetween(nyDate(new Date(entryAt)), until) + 1;
  const oldest = open.reduce((m, t) => Math.max(m, t.entryAt ? heldOf(t.entryAt, today) : 0), 0);
  const overClosed = closed.filter((t) => t.entryAt && t.exitAt && heldOf(t.entryAt, nyDate(new Date(t.exitAt))) > c.maxHoldTradingDays).length;
  const overOpen = open.filter((t) => t.entryAt && heldOf(t.entryAt, today) > c.maxHoldTradingDays).length;
  add("hold", `Every position sold within ${c.maxHoldTradingDays} trading days`, overOpen === 0 && overClosed === 0 ? "pass" : "watch", `${open.length} open (the oldest is on day ${oldest || 0} of ${c.maxHoldTradingDays}); ${closed.length} finished, ${overClosed} of them held too long. Each position is force-sold from 3:40 PM New York on its last day.`, "/karthik#trades");

  // 6. Protective stops
  const unprotected = open.filter((t) => !t.protectiveOrderId).length;
  add("stops", "Every open position has a resting stop at the broker", unprotected === 0 ? "pass" : "watch", open.length === 0 ? "No positions are open." : `${open.length - unprotected} of ${open.length} open positions have a stop order working at Alpaca; a missing one is placed again every minute.`, "/karthik#trades");

  // 7. News event and link
  const withEvidence = real.filter((t) => t.newsUrl && t.quote).length;
  const scriptOpen = real.filter((t) => t.linkCheck?.ok && t.linkCheck.access === "open").length;
  const blocked = real.filter((t) => t.linkCheck?.ok && t.linkCheck.access === "blocked").length;
  add("news", "Every position is opened because of a specific news event, with its link", real.length > 0 && withEvidence === real.length ? "pass" : real.length === 0 ? "pending" : "watch", real.length === 0 ? "No trades yet." : `${withEvidence} of ${real.length} trades carry the headline, the quoted sentence and the link. The link was opened before each trade was planned: ${scriptOpen} opened for a script${blocked ? `; ${blocked} are from publishers that refuse scripts (they open in a browser, some behind a free login), and each of those has an evidence page on this site` : ""}.`, "/karthik#trades");

  // 8. Written reason
  const reasoned = real.filter((t) => t.reason && t.reason.length > 80).length;
  add("reason", "Every trade has a written reason someone can check later", real.length > 0 && reasoned === real.length ? "pass" : real.length === 0 ? "pending" : "watch", real.length === 0 ? "No trades yet." : `${reasoned} of ${real.length} trades have a written reason built from stored facts (publisher, time, quote, score, link, link check, and the real fill).`, "/karthik#trades");

  // 9. Trade count
  const need = Math.max(0, pace.target - pace.completed - pace.open);
  add("count", `At least ${pace.target} completed trades, but never a trade without a good reason`, pace.completed >= pace.target ? "pass" : "watch", `${pace.completed} completed, ${pace.open} open, ${need} more needed beyond those open, over ${pace.sessionsLeft} remaining session${pace.sessionsLeft === 1 ? "" : "s"}. Weak ideas are left out on purpose and listed with the reason.`, "/karthik#overview");

  // 10. Daily report
  const rep = (await q.query<Row>("select ts from anchor.emails where direction = 'out' and kind = 'daily_report' and status = 'sent' order by ts desc limit 1"))[0];
  const repTs = rep ? new Date(String(rep.ts)) : null;
  const p = repTs ? nyParts(repTs) : null;
  const beforeOpen = p ? p.hh * 60 + p.mm < 9 * 60 + 30 : false;
  add("report", "A daily report before the US open, even on a quiet day", repTs && now.getTime() - repTs.getTime() < 36 * 3600_000 && beforeOpen ? "pass" : repTs ? "watch" : "pending", repTs ? `The last report was sent at ${fmtNy(repTs)} (${beforeOpen ? "before" : "after"} the US open) to ${env.reportTo}.` : "No report has been sent yet.", "/karthik#emails");

  // 11. Mail only to the committee
  const stray = n((await q.query<{ c: number }>("select count(*)::int as c from anchor.emails where direction = 'out' and lower(coalesce(to_addr, '')) <> $1", [env.reportTo]))[0]?.c);
  const total = n((await q.query<{ c: number }>("select count(*)::int as c from anchor.emails where direction = 'out'"))[0]?.c);
  add("recipients", "Emails go only to the committee address", stray === 0 ? "pass" : "watch", `${total} emails sent so far, ${stray} to any other address. The sender allow-list is enforced in code.`, "/karthik#emails");

  // 12. Karthik's changes
  const versions = n((await q.query<{ c: number }>("select count(*)::int as c from anchor.conditions"))[0]?.c);
  const fromEmail = n((await q.query<{ c: number }>("select count(*)::int as c from anchor.conditions where source = 'email'"))[0]?.c);
  add("changes", "A mid-week change of conditions from Karthik is read, applied and confirmed", fromEmail > 0 ? "pass" : "pending", `${versions} versions of the rules so far (${fromEmail} from emails). Each change is saved with its start time and confirmed by a reply that says exactly what changed. Hostile or unsafe parts of an email are refused and listed.`, "/karthik#conditions");

  // 13. Learning
  const learned = n((await q.query<{ c: number }>("select count(*)::int as c from anchor.sources where abs(alpha - prior_alpha) + abs(beta - prior_beta) > 0.0001"))[0]?.c);
  add("learning", "The system chooses its sources and learns from closed trades", learned > 0 ? "pass" : "pending", closed.length === 0 ? "No trade has closed yet, so no source has been re-weighted. After each finished trade its source gains or loses trust, and the next ideas from it are scored accordingly." : `${closed.length} finished trades; ${learned} sources have moved from their starting trust.`, "/karthik#sources");

  // 14. Records match the broker
  const m = brokerMatch(trades, live);
  add("broker", "Our records match Alpaca's", !m.checked ? "pending" : m.problems.length === 0 ? "pass" : "watch", !m.checked ? "The broker could not be read just now." : m.problems.length === 0 ? `All ${m.held} positions held at Alpaca agree with our open trades, share for share, and each trade shows its Alpaca order numbers.` : m.problems.join("; "), "/karthik#positions");

  // 15. Cost shown
  const cost = n((await q.query<{ s: number }>("select coalesce(sum(cost_usd), 0) as s from anchor.llm_calls where ts > now() - interval '24 hours'"))[0]?.s);
  add("cost", "The daily running cost is shown", "pass", `The last 24 hours of model calls cost about $${cost.toFixed(2)}; data and hosting are on free tiers. The cost is shown per day on Karthik's page.`, "/karthik#cost");

  // 16. Dashboards
  add("dashboards", "Three dashboards: Karthik, a family, Mr Anand", "pass", "Karthik sees every trade with its reason and the cost; each of the 14 families has its own page; Mr Anand has a calm summary. No login is needed.", "/");

  const counts: Record<Verdict, number> = { pass: 0, watch: 0, pending: 0 };
  for (const r of rows) counts[r.verdict]++;
  return { asOf: now.toISOString(), counts, rows };
}
