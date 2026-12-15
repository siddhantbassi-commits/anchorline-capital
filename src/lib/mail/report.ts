import type { Queryable, Row } from "../db/port";
import { getEnv } from "../env";
import type { Broker } from "../exec/broker";
import { currentConditions, iso, kvGet, kvSet, n, nn } from "../store";
import { describeConditions } from "../strategy/conditions";
import { PACE_DEADLINE, TARGET_TRADES } from "../strategy/plan";
import { fmtIst, fmtNy, nyDate, nyWallToUtc, tradingDaysBetween } from "../time";
import { sendMail } from "./transport";

const usd = (v: number, d = 0): string => `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const pct = (v: number): string => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface ReportData {
  tradeDate: string;
  equity: number;
  cash: number;
  totalPnl: number;
  totalPct: number;
  dayChange: number;
  closed: Row[];
  opened: Row[];
  withdrawn: Row[];
  planned: Row[];
  quiet: boolean;
  quietReason: string | null;
  skippedTop: { ticker: string; why: string }[];
  carried: Row[];
  conditionsVersion: number;
  conditionLines: string[];
  lastChange: string | null;
  mails: Row[];
  trustMoves: Row[];
  llmUsd: number;
  llmCalls: number;
  pace: { done: number; open: number };
  alerts: string[];
}

export async function gatherReport(q: Queryable, broker: Broker | null, now: Date, tradeDate: string): Promise<ReportData> {
  const cursor = (await kvGet<{ at: string }>(q, "report_cursor"))?.at ?? new Date(now.getTime() - 30 * 3600_000).toISOString();
  let equity = 100_000, cash = 100_000, last = 100_000;
  const alerts: string[] = [];
  try {
    if (broker) {
      const a = await broker.account();
      equity = a.equity; cash = a.cash; last = a.lastEquity || 100_000;
    } else throw new Error("no broker");
  } catch (e) {
    const s = (await q.query<Row>("select equity, cash from anchor.snapshots order by ts desc limit 1"))[0];
    if (s) { equity = n(s.equity); cash = n(s.cash); }
    alerts.push(`Live account figures were unavailable (${e instanceof Error ? e.message.slice(0, 80) : "error"}); the last recorded values are shown.`);
  }
  const plan = (await q.query<Row>("select * from anchor.plans where trade_date = $1", [tradeDate]))[0];
  const cond = await currentConditions(q, now);
  const chg = (await q.query<Row>("select effective_from, summary from anchor.conditions where source = 'email' order by version desc limit 1"))[0];
  const spent = (await q.query<Row>("select coalesce(sum(cost_usd),0) usd, count(*)::int c from anchor.llm_calls where ts > now() - interval '24 hours'"))[0];
  const done = n((await q.query<{ c: number }>("select count(*)::int c from anchor.trades where status = 'closed'"))[0]?.c);
  const open = n((await q.query<{ c: number }>("select count(*)::int c from anchor.trades where status in ('open','closing','submitted')"))[0]?.c);
  return {
    tradeDate, equity, cash, totalPnl: equity - 100_000, totalPct: ((equity - 100_000) / 100_000) * 100, dayChange: equity - last,
    closed: await q.query<Row>("select * from anchor.trades where status = 'closed' and exit_at > $1 order by exit_at", [cursor]),
    opened: await q.query<Row>("select * from anchor.trades where status in ('open','closing') and entry_at > $1 order by entry_at", [cursor]),
    withdrawn: await q.query<Row>("select ticker, company, status, note from anchor.trades where status in ('cancelled','failed') and updated_at > $1 and note is not null order by updated_at", [cursor]),
    planned: await q.query<Row>("select t.*, s.name as source_name from anchor.trades t left join anchor.sources s on s.id = t.source_id where t.status = 'planned' and t.plan_id = $1 order by t.score desc", [plan ? n(plan.id) : -1]),
    quiet: plan ? Boolean(plan.quiet) : true,
    quietReason: plan ? ((plan.quiet_reason as string) ?? null) : "No plan was produced for this session.",
    skippedTop: ((plan?.skipped as { ticker: string; why: string }[]) ?? []).slice(0, 4),
    carried: await q.query<Row>("select * from anchor.trades where status in ('open','closing') and (entry_at <= $1 or entry_at is null) order by exit_by", [cursor]),
    conditionsVersion: cond.version, conditionLines: describeConditions(cond.params), lastChange: chg ? `${chg.summary} (from ${fmtNy(new Date(iso(chg.effective_from) as string))})` : null,
    mails: await q.query<Row>("select from_addr, subject, status, intent, note, authorized, ts from anchor.emails where direction = 'in' and ts > $1 and not (note like 'Automatic or own message%') order by ts", [cursor]),
    trustMoves: await q.query<Row>("select l.*, s.name as source_name, t.ticker from anchor.source_trust_log l join anchor.sources s on s.id = l.source_id left join anchor.trades t on t.id = l.trade_id where l.ts > $1 order by l.ts", [cursor]),
    llmUsd: n(spent?.usd), llmCalls: n(spent?.c), pace: { done, open }, alerts,
  };
}

const money = (v: unknown): string => (v == null ? "n/a" : usd(n(v), 2));

export function renderReport(d: ReportData, now: Date, appUrl: string): { subject: string; text: string; html: string } {
  const dateLabel = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(nyWallToUtc(d.tradeDate, 12));
  const headline = d.planned.length ? `${d.planned.length} trade${d.planned.length > 1 ? "s" : ""} planned for the open` : "no trade planned today";
  const subject = `Anchorline pilot report, ${dateLabel}: ${headline}`;

  const T: string[] = [];
  const H: string[] = [];
  const h = (s: string): void => { T.push("", s.toUpperCase()); H.push(`<h3 style="margin:22px 0 6px;font:600 13px Arial;letter-spacing:.08em;color:#8a6d2f;text-transform:uppercase">${esc(s)}</h3>`); };
  const p = (s: string, htmlS?: string): void => { T.push(s); H.push(`<p style="margin:4px 0;font:14px/1.5 Arial;color:#1c2333">${htmlS ?? esc(s)}</p>`); };
  const li = (s: string, htmlS?: string): void => { T.push(` - ${s}`); H.push(`<div style="margin:3px 0 3px 12px;font:14px/1.5 Arial;color:#1c2333">&bull; ${htmlS ?? esc(s)}</div>`); };

  T.push(`ANCHORLINE CAPITAL PILOT: ${dateLabel}, before the US market opens (${fmtNy(now)} / ${fmtIst(now)})`);
  H.push(`<div style="font:600 18px Georgia,serif;color:#0b1020">Anchorline Capital pilot</div><div style="font:13px Arial;color:#5a6478;margin-bottom:6px">${esc(dateLabel)}, before the US market opens (${esc(fmtNy(now))} / ${esc(fmtIst(now))})</div>`);

  h("Where we stand");
  p(`Portfolio ${usd(d.equity)} (${pct(d.totalPct)} since the start, ${usd(d.totalPnl)}); yesterday ${usd(d.dayChange)}. Cash ${usd(d.cash)}.`);
  p(`Completed trades: ${d.pace.done} of ${TARGET_TRADES} needed by ${PACE_DEADLINE}; ${d.pace.open} open.`);
  {
    const today = nyDate(now);
    const left = today > PACE_DEADLINE ? 0 : Math.max(0, tradingDaysBetween(today, PACE_DEADLINE) + 1);
    const need = Math.max(0, TARGET_TRADES - d.pace.done - d.pace.open);
    if (need > 0) p(left > 0 ? `Pace: ${need} more trades would be needed over ${left} remaining trading day${left === 1 ? "" : "s"} to reach ${TARGET_TRADES}. The minimum score eases only a little when behind; a trade still needs a verified link and a checkable reason, so the target may be missed rather than met with weak trades.` : `Pace: the target of ${TARGET_TRADES} trades by ${PACE_DEADLINE} has passed with ${d.pace.done} completed and ${d.pace.open} still open.`);
  }
  for (const a of d.alerts) li(`Note: ${a}`);

  h("Today's plan");
  if (d.planned.length === 0) {
    p(`Nothing is being bought today. ${d.quietReason ?? ""}`);
    for (const s of d.skippedTop) li(`${s.ticker}: ${s.why}`);
    p("A quiet day is a deliberate choice: a trade without a good, checkable reason is worse than no trade.");
  } else {
    for (const t of d.planned) {
      const who = `${t.ticker}${t.company ? ` (${t.company})` : ""}`;
      const sizeTxt = `${n(t.qty)} shares, about ${usd(n(t.planned_notional))}`;
      const why = `${String(t.quote ?? t.news_title ?? "").replace(/\s+/g, " ").slice(0, 220)}`;
      const tail = `Reported by ${t.source_name ?? "the news feed"}. Sell by ${String(t.exit_by).slice(0, 10)}, stop ${money(t.stop_price)}, target ${money(t.target_price)}. Score ${n(t.score).toFixed(2)}.`;
      T.push(` - BUY ${who}: ${sizeTxt}.`, `     Why: \u201C${why}\u201D`, `     ${tail}`, `     News: ${t.news_url}`, `     Evidence page: ${appUrl}/evidence/${t.id}`);
      H.push(`<div style="margin:8px 0 8px 12px;font:14px/1.5 Arial;color:#1c2333"><b>BUY ${esc(who)}</b>: ${esc(sizeTxt)}.<br><i>Why:</i> \u201C${esc(why)}\u201D<br><span style="color:#5a6478">${esc(tail)}</span><br><a href="${esc(String(t.news_url))}" style="color:#8a6d2f">Read the news</a> &middot; <a href="${esc(appUrl)}/evidence/${esc(String(t.id))}" style="color:#8a6d2f">Evidence page</a></div>`);
    }
    p("Each trade's full written reason, score breakdown and link check are on the dashboard.");
  }

  h("Since the last report");
  if (d.closed.length === 0 && d.opened.length === 0) p("No trades were bought or sold since the last report.");
  for (const t of d.withdrawn) li(`Not bought: ${t.ticker}${t.company ? ` (${t.company})` : ""}. ${String(t.note ?? "").slice(0, 300)}`);
  for (const t of d.opened) li(`Bought ${n(t.qty)} ${t.ticker}${t.company ? ` (${t.company})` : ""} at ${money(t.entry_price)}; to be sold by ${String(t.exit_by).slice(0, 10)}, stop ${money(t.stop_price)}, target ${money(t.target_price)}. Because: \u201C${String(t.quote ?? t.news_title ?? "").replace(/\s+/g, " ").slice(0, 200)}\u201D News: ${t.news_url} Evidence page: ${appUrl}/evidence/${t.id}`);
  for (const t of d.closed) li(`Sold ${n(t.qty)} ${t.ticker} at ${money(t.exit_price)} (${String(t.exit_reason ?? "").replace(/_/g, " ")}): ${n(t.pnl) >= 0 ? "gain" : "loss"} of ${usd(Math.abs(n(t.pnl)), 2)} (${pct(n(t.return_pct))}). It was bought because: ${String(t.quote ?? t.news_title ?? "").slice(0, 160)}`);
  if (d.carried.length) {
    p("Still held from earlier:");
    for (const t of d.carried) li(`${t.ticker}: ${n(t.qty)} shares bought at ${money(t.entry_price)}; must be sold by ${String(t.exit_by).slice(0, 10)}. News: ${t.news_url}`);
  }
  if (d.trustMoves.length) {
    p("What the system learned from closed trades:");
    for (const m of d.trustMoves) li(`${m.source_name}: trust ${(n(m.trust_before) * 100).toFixed(0)}% to ${(n(m.trust_after) * 100).toFixed(0)}% after ${m.ticker ?? "a trade"} (${m.outcome}).`);
  }

  h("Emails received");
  if (d.mails.length === 0) p("No emails arrived since the last report.");
  for (const m of d.mails) li(`From ${m.from_addr}: "${String(m.subject ?? "").slice(0, 80)}": ${m.authorized ? String(m.note ?? "handled") : "not from the committee address, so no instruction in it was followed."}`);

  h("Conditions in force");
  p(`Version ${d.conditionsVersion}.${d.lastChange ? ` Last change from your email: ${d.lastChange}` : ""}`);
  for (const l of d.conditionLines) li(l);

  h("Cost of running the system");
  p(`Last 24 hours: ${d.llmCalls} model calls, about ${usd(d.llmUsd, 4)} at list prices (an estimate; data and hosting are on free tiers).`);

  p("");
  const link = appUrl ? `${appUrl}/karthik` : "";
  if (link) {
    T.push(`Dashboard: ${link}`);
    H.push(`<p style="margin:18px 0 0;font:14px Arial"><a href="${esc(link)}" style="color:#8a6d2f">Open the full dashboard</a></p>`);
  }
  T.push("", "Paper trading only. No real money. A learning exercise, not investment advice.");
  H.push(`<p style="margin:14px 0 0;font:12px Arial;color:#7b8498">Paper trading only. No real money. A learning exercise, not investment advice.</p>`);
  const html = `<div style="max-width:680px;margin:0 auto;padding:22px;background:#fbf9f4;border:1px solid #e6dfcf">${H.join("")}</div>`;
  return { subject, text: T.join("\n"), html };
}

/** Builds and sends the evening report. Always sends something, including on a quiet day. */
export async function sendDailyReport(q: Queryable, broker: Broker | null, now: Date, tradeDate: string): Promise<{ sent: boolean; note: string }> {
  const env = getEnv();
  const d = await gatherReport(q, broker, now, tradeDate);
  const m = renderReport(d, now, env.appUrl);
  const r = await sendMail(q, { to: env.reportTo, subject: m.subject, text: m.text, html: m.html, kind: "daily_report" });
  if (r.sent || env.mailMode === "sandbox" || !env.smtpUser) {
    await q.query("update anchor.plans set report_sent_at = now() where trade_date = $1", [tradeDate]);
    await kvSet(q, "report_cursor", { at: now.toISOString() });
  }
  return { sent: r.sent, note: r.note };
}

export { nn };
