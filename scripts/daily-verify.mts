/**
 * Read-only check of the live pilot at a given point of the trading day. Prints PASS / FAIL / INFO lines and ends with a
 * count of failures (exit code 1 when there is any). It never writes to the database, never places or changes an order and sends no mail.
 *   npx tsx scripts/daily-verify.mts <stage>
 * Stages: plan (after 07:30 NY), report (after 08:45), preopen (after 09:40), open (after 09:55), midday (about 11:30), exit (after 16:05).
 * Needs DATABASE_URL, ALPACA_KEY_ID and ALPACA_SECRET_KEY in .env.local. The site address defaults to the production alias.
 */
import fs from "node:fs";
for (const l of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const i = l.indexOf("=");
  if (i > 0 && !l.startsWith("#")) {
    const k = l.slice(0, i);
    if (["DATABASE_URL", "ALPACA_KEY_ID", "ALPACA_SECRET_KEY", "REPORT_TO"].includes(k)) process.env[k] = l.slice(i + 1).trim().replace(/^"|"$/g, "");
  }
}
const SITE = process.env.SITE_URL ?? "https://anchorline-capital-theta.vercel.app";
const root = new URL("../src/lib", import.meta.url).pathname;
const { createPgDb } = await import(root + "/db/pg");
const { getBroker } = await import(root + "/exec/broker");
const { nyDate, nyParts, tradingDaysBetween, nyWallToUtc } = await import(root + "/time");
const { currentConditions } = await import(root + "/store");

const stage = (process.argv[2] ?? "common").toLowerCase();
const db = await createPgDb(process.env.DATABASE_URL!, { max: 1 });
const now = new Date();
const today = nyDate(now);
const np = nyParts(now);
const dayStart = nyWallToUtc(today, 0, 0).toISOString();
let fails = 0;
const out = (kind: "PASS" | "FAIL" | "INFO", id: string, detail: string): void => {
  if (kind === "FAIL") fails++;
  console.log(`${kind} ${id}: ${detail}`);
};
const check = (ok: boolean, id: string, good: string, bad: string): void => out(ok ? "PASS" : "FAIL", id, ok ? good : bad);
const n = (v: unknown): number => Number(v ?? 0);

console.log(`== daily verify, stage "${stage}", ${now.toISOString()} (NY ${today} ${String(np.hh).padStart(2, "0")}:${String(np.mm).padStart(2, "0")}) ==`);

// ---- always: the site and the scheduler
async function get(path: string): Promise<{ status: number; body: string; ms: number }> {
  const t0 = Date.now();
  try {
    const r = await fetch(SITE + path, { signal: AbortSignal.timeout(20_000) });
    return { status: r.status, body: await r.text(), ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, body: String(e), ms: Date.now() - t0 };
  }
}
const h = await get("/api/health");
let health: { commit?: string; ok?: boolean; paperOnly?: boolean; health?: { lastTickAt?: string; sourcesOk?: number; sourcesTotal?: number; alerts?: string[] } } = {};
try { health = JSON.parse(h.body); } catch { /* reported below */ }
check(h.status === 200 && health.ok === true, "health", `ok, commit ${health.commit}, paper only ${health.paperOnly}`, `health endpoint answered ${h.status}`);
const tickAge = health.health?.lastTickAt ? (now.getTime() - new Date(health.health.lastTickAt).getTime()) / 1000 : null;
check(tickAge != null && tickAge < 240, "scheduler", `last tick ${Math.round(tickAge ?? 0)}s ago`, `last tick ${tickAge == null ? "never" : Math.round(tickAge) + "s ago"}`);
check((health.health?.alerts ?? []).length === 0, "alerts", "no alerts", `ALERTS: ${(health.health?.alerts ?? []).join(" | ")}`);
check((health.health?.sourcesOk ?? 0) >= 4, "sources", `${health.health?.sourcesOk}/${health.health?.sourcesTotal} news sources answering`, `only ${health.health?.sourcesOk}/${health.health?.sourcesTotal} news sources answering`);
const fam = (await get("/family")).body.match(/\/family\/[a-f0-9]{18}/)?.[0] ?? "/family";
const lastTrade = n((await db.query("select max(id) as m from anchor.trades"))[0]?.m);
for (const p of ["/", "/karthik", "/anand", "/how", "/compliance", "/api/view/compliance", "/api/export/trades", fam, `/evidence/${lastTrade}`]) {
  const r = await get(p);
  check(r.status === 200, `page ${p}`, `200 in ${r.ms} ms`, `HTTP ${r.status}`);
}
check((await get("/family/garbage123")).status === 404, "404 handling", "unknown family link answers 404", "unknown family link did not answer 404");

const cond = await currentConditions(db, now);
const c = cond.params as unknown as { maxPositionPct: number; cashReservePct: number; maxHoldTradingDays: number; maxOpenPositions: number };
out("INFO", "rules", `conditions v${cond.version} (${cond.source}): cap ${c.maxPositionPct}%, reserve ${c.cashReservePct}%, hold ${c.maxHoldTradingDays} days, max open ${c.maxOpenPositions}`);

const planRow = (await db.query("select id, status, summary, quiet, quiet_reason, chosen, skipped, report_sent_at from anchor.plans where trade_date = $1", [today]))[0] as Record<string, unknown> | undefined;
const todays = (await db.query("select t.id, t.ticker, t.status, t.event_type, t.score, t.news_url, t.quote, t.reason, t.note, t.protective_order_id, t.qty, t.entry_price, e.sector, n.url_status from anchor.trades t join anchor.plans p on p.id = t.plan_id left join anchor.events e on e.id = t.event_id left join anchor.news_items n on n.id = t.news_id where p.trade_date = $1 order by t.id", [today])) as Record<string, unknown>[];

if (stage === "plan") {
  check(!!planRow, "plan exists", `plan for ${today}: ${planRow?.quiet ? "QUIET day" : "trading day"}; ${String(planRow?.summary ?? "").slice(0, 160)}`, `no plan row for ${today}`);
  const err = (await db.query("select value from anchor.kv where key = 'plan_error'"))[0];
  check(!err, "plan error", "no plan error recorded", `plan_error: ${JSON.stringify(err?.value).slice(0, 200)}`);
  const planned = todays.filter((t) => ["planned", "submitted", "open", "closing", "closed"].includes(String(t.status)));
  out("INFO", "planned trades", `${planned.length}: ${planned.map((t) => `${t.ticker}(${t.event_type},${Number(t.score).toFixed(2)},link ${t.url_status})`).join(" ")}`);
  check(planned.every((t) => t.news_url && t.quote && String(t.reason ?? "").length > 80), "reasons", "every planned trade has a link, a quote and a written reason", "a planned trade is missing its link, quote or reason");
  const blocked = planned.filter((t) => [401, 403, 429, 999].includes(n(t.url_status)));
  check(blocked.length === 0, "links open for scripts", "every planned trade's link opens for a script", `${blocked.length} planned trade(s) rest on a link a script cannot open: ${blocked.map((t) => t.ticker).join(", ")}`);
  const live = (await db.query("select ticker, event_type, status from anchor.trades where status in ('planned','submitted','open','closing')")) as Record<string, unknown>[];
  const ups = live.filter((t) => t.event_type === "analyst_upgrade").length;
  out("INFO", "analyst upgrades", `${ups} open or planned (the limit applies to new ideas; trades opened on 15 Dec before it existed are counted)`);
  const bySector = new Map<string, number>();
  for (const t of planned) { const k = `${t.sector}|${t.event_type}`; bySector.set(k, (bySector.get(k) ?? 0) + 1); }
  check([...bySector.values()].every((v) => v <= 2), "theme limit", "no more than two planned trades on the same news in the same sector", `theme over the limit: ${[...bySector.entries()].filter(([, v]) => v > 2).map(([k]) => k).join(", ")}`);
  const skipped = (planRow?.skipped as { ticker: string; why: string }[] | undefined) ?? [];
  const linkSkips = skipped.filter((s) => /refuses automated checks|could not be verified/i.test(s.why));
  out("INFO", "ideas lost to the link rule", `${linkSkips.length} (${linkSkips.slice(0, 6).map((s) => s.ticker).join(", ")})`);
  out("INFO", "other skip reasons", skipped.slice(0, 8).map((s) => `${s.ticker}: ${s.why.slice(0, 70)}`).join(" | "));
}

if (stage === "report") {
  const rep = (await db.query("select ts, status, subject from anchor.emails where direction = 'out' and kind = 'daily_report' and ts >= $1 order by ts desc limit 1", [dayStart]))[0] as Record<string, unknown> | undefined;
  check(!!rep && rep.status === "sent", "daily report", `sent ${rep ? new Date(String(rep.ts)).toISOString() : ""}: ${String(rep?.subject ?? "").slice(0, 90)}`, `no sent daily report yet today (${rep ? "status " + rep.status : "none"})`);
  if (rep) {
    const p = nyParts(new Date(String(rep.ts)));
    check(p.hh * 60 + p.mm < 9 * 60 + 30, "report before the open", `sent at ${p.hh}:${String(p.mm).padStart(2, "0")} NY`, `sent after the open (${p.hh}:${String(p.mm).padStart(2, "0")} NY)`);
  }
  const stray = n((await db.query("select count(*)::int as c from anchor.emails where direction = 'out' and lower(coalesce(to_addr,'')) <> $1", [(process.env.REPORT_TO ?? "squad_1@pg27.mesaschool.co").toLowerCase()]))[0]?.c);
  check(stray === 0, "mail recipients", "every email went to the committee address", `${stray} email(s) went elsewhere`);
  const failedMail = (await db.query("select kind, status, note from anchor.emails where direction = 'out' and status = 'failed' and ts >= $1", [dayStart])) as Record<string, unknown>[];
  out("INFO", "failed send attempts today", failedMail.length ? failedMail.map((m) => `${m.kind}: ${String(m.note).slice(0, 80)}`).join(" | ") : "none");
}

if (stage === "preopen") {
  const job = (await db.query("select finished_at, ok, detail from anchor.job_runs where job = 'preopen' and key = $1", [today]))[0] as Record<string, unknown> | undefined;
  check(!!job && !!job.finished_at && job.ok === true, "pre-open review ran", `ran: ${JSON.stringify(job?.detail).slice(0, 220)}`, "the 9:20 AM pre-open review has not completed today");
  const wd = todays.filter((t) => /pre-open self-review/.test(String(t.note ?? "")));
  out("INFO", "withdrawn by the review", wd.length ? wd.map((t) => `${t.ticker}: ${String(t.note).slice(0, 140)}`).join(" | ") : "none");
  if (wd.length) {
    const am = n((await db.query("select count(*)::int as c from anchor.emails where direction = 'out' and kind = 'amendment' and ts >= $1", [dayStart]))[0]?.c);
    check(am > 0, "review email", "the committee was told", "trades were withdrawn but no email was recorded");
  }
}

if (["open", "midday", "exit"].includes(stage)) {
  const broker = getBroker();
  const acct = await broker.account();
  const positions = await broker.positions();
  const orders = await broker.listOrders({ status: "open" });
  const trades = (await db.query("select id, ticker, status, qty, entry_at, entry_price, stop_price, protective_order_id, exit_by, note from anchor.trades order by id")) as Record<string, unknown>[];
  out("INFO", "account", `equity ${acct.equity}, cash ${acct.cash}, ${positions.length} positions, ${orders.length} working orders`);
  check(acct.cash > 0 && acct.cash / acct.equity >= c.cashReservePct / 100 - 0.001, "cash reserve", `cash ${(100 * acct.cash / acct.equity).toFixed(1)}% of equity`, `cash ${(100 * acct.cash / acct.equity).toFixed(1)}% is below the ${c.cashReservePct}% reserve`);
  const biggest = [...positions].sort((a, b) => b.marketValue - a.marketValue)[0];
  check(!biggest || biggest.marketValue / acct.equity <= c.maxPositionPct / 100, "position cap", biggest ? `largest ${biggest.symbol} ${(100 * biggest.marketValue / acct.equity).toFixed(1)}%` : "nothing held", `${biggest?.symbol} is ${(100 * (biggest?.marketValue ?? 0) / acct.equity).toFixed(1)}% of the portfolio`);
  const open = trades.filter((t) => t.status === "open" || t.status === "closing");
  const mismatch: string[] = [];
  for (const t of open) {
    const p = positions.find((x) => x.symbol.toUpperCase() === String(t.ticker).toUpperCase());
    if (!p) mismatch.push(`${t.ticker} recorded open, not held`);
    else if (Math.abs(p.qty - n(t.qty)) > 1e-6 && t.status === "open") mismatch.push(`${t.ticker} ${t.qty} recorded, ${p.qty} held`);
  }
  for (const p of positions) if (!open.some((t) => String(t.ticker).toUpperCase() === p.symbol.toUpperCase())) mismatch.push(`${p.symbol} held, not recorded`);
  check(mismatch.length === 0, "records match Alpaca", `${open.length} open trades match ${positions.length} positions`, mismatch.join("; "));
  const bare = open.filter((t) => t.status === "open" && !orders.some((o) => o.symbol.toUpperCase() === String(t.ticker).toUpperCase() && o.side === "sell"));
  check(bare.length === 0, "stops at the broker", "every open position has a working sell stop", `no working stop for: ${bare.map((t) => t.ticker).join(", ")}`);
  const over = open.filter((t) => t.entry_at && tradingDaysBetween(nyDate(new Date(String(t.entry_at))), today) + 1 > c.maxHoldTradingDays);
  check(over.length === 0 || np.hh * 60 + np.mm < 9 * 60 + 35, "hold limit", `oldest open position is within ${c.maxHoldTradingDays} days`, `held past the limit: ${over.map((t) => t.ticker).join(", ")}`);
  const stuckPlanned = todays.filter((t) => t.status === "planned");
  if (stage !== "exit") check(stuckPlanned.length === 0 || np.hh * 60 + np.mm < 9 * 60 + 50, "planned trades sent", "no planned trade left unsent", `still planned: ${stuckPlanned.map((t) => t.ticker).join(", ")}`);
  const stuckSub = trades.filter((t) => t.status === "submitted");
  check(stuckSub.length === 0, "orders filled", "no buy order waiting", `submitted but not filled: ${stuckSub.map((t) => t.ticker).join(", ")}`);
  const failed = todays.filter((t) => t.status === "failed");
  check(failed.length === 0, "failed orders", "none failed today", `failed: ${failed.map((t) => `${t.ticker}: ${String(t.note).slice(0, 100)}`).join(" | ")}`);
  out("INFO", "today's trades", todays.map((t) => `${t.ticker}:${t.status}${t.status === "cancelled" ? " (" + String(t.note ?? "").slice(0, 60) + ")" : ""}`).join(" | ") || "none");
  const errs = (await db.query("select ts, message from anchor.audit where kind = 'error' and ts >= $1 and message not like '%took longer than%' order by id desc limit 6", [dayStart])) as Record<string, unknown>[];
  check(errs.length === 0, "audit errors", "none today", errs.map((e) => `${new Date(String(e.ts)).toISOString().slice(11, 19)} ${String(e.message).slice(0, 120)}`).join(" | "));
  const slow = n((await db.query("select count(*)::int as c from anchor.audit where kind = 'slow' and ts >= $1", [dayStart]))[0]?.c);
  out("INFO", "slow steps today", String(slow));
}

if (stage === "midday") {
  const runs = (await db.query("select key, ok from anchor.job_runs where job = 'intraday' and key like $1 order by key", [today + "%"])) as Record<string, unknown>[];
  out("INFO", "intraday passes", runs.map((r) => `${r.key}:${r.ok}`).join(" ") || "none yet");
}

if (stage === "exit") {
  const closedToday = (await db.query("select ticker, exit_reason, pnl, return_pct, exit_at from anchor.trades where status = 'closed' and exit_at >= $1 order by exit_at", [dayStart])) as Record<string, unknown>[];
  out("INFO", "closed today", closedToday.map((t) => `${t.ticker} ${t.exit_reason} ${Number(t.pnl).toFixed(2)} (${Number(t.return_pct).toFixed(2)}%)`).join(" | ") || "none");
  const closing = n((await db.query("select count(*)::int as c from anchor.trades where status = 'closing' and updated_at < now() - interval '15 minutes'"))[0]?.c);
  check(closing === 0, "sells filled", "no sell order stuck", `${closing} sell order(s) not filled for over 15 minutes`);
  const learned = n((await db.query("select count(*)::int as c from anchor.sources where abs(alpha - prior_alpha) + abs(beta - prior_beta) > 0.0001"))[0]?.c);
  const closedAll = n((await db.query("select count(*)::int as c from anchor.trades where status = 'closed'"))[0]?.c);
  check(closedAll === 0 || learned > 0, "learning", `${closedAll} closed trades; ${learned} sources have moved from their prior`, `${closedAll} closed trades but no source has moved`);
  const dueToday = (await db.query("select ticker, exit_by from anchor.trades where status in ('open','closing') and exit_by <= $1", [today])) as Record<string, unknown>[];
  check(dueToday.length === 0, "due positions sold", "no position is still open on or after its last day", `still open on its last day: ${dueToday.map((t) => t.ticker).join(", ")}`);
}

console.log(`== ${fails} failure(s) ==`);
await db.close();
process.exit(fails > 0 ? 1 : 0);
