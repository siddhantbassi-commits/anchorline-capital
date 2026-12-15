import { getBroker } from "./exec/broker";
import type { Queryable, Row } from "./db/port";
import { getEnv } from "./env";
import { currentConditions, iso, n, nn } from "./store";
import { describeConditions } from "./strategy/conditions";
import { TARGET_TRADES, PACE_DEADLINE } from "./strategy/plan";
import { trustOf } from "./strategy/score";
import { fmtIst, fmtNy, isTradingDay, marketClock, nyDate, nyParts, tradingDaysBetween } from "./time";

/**
 * Everything the dashboards show, read from our own records and (for live prices) from the broker.
 * One place, so the three role views can never disagree about a number.
 */

export const START_EQUITY = 100_000;

export interface MarketInfo {
  session: "closed" | "pre" | "open" | "after";
  tradingDay: boolean;
  nyTime: string;
  istTime: string;
  minutesToChange: number;
  nextOpenIso: string;
  label: string;
}

export interface PositionView {
  tradeId: number | null;
  ticker: string;
  company: string | null;
  qty: number;
  price: number;
  value: number;
  weightPct: number;
  unrealizedPl: number;
  unrealizedPct: number;
  entryDate: string | null;
  exitBy: string | null;
  tradingDaysLeft: number | null;
  stopPrice: number | null;
  targetPrice: number | null;
}

export interface TapeItem {
  symbol: string;
  price: number;
  changePct: number | null;
  kind: "position" | "index";
}

export interface LiveState {
  asOf: string;
  /** "live" when read from the broker just now, "recorded" when the broker was unreachable and the last stored snapshot is shown. */
  source: "live" | "recorded";
  market: MarketInfo;
  equity: number;
  cash: number;
  invested: number;
  dayChange: number;
  dayChangePct: number;
  totalPnl: number;
  totalPnlPct: number;
  positions: PositionView[];
  tape: TapeItem[];
  /** The S&P 500 (SPY) since the close before the pilot began, for comparison; null until a starting price is stored. */
  spyPct: number | null;
}

export interface BrokerMatch {
  /** False when the broker could not be read just now, so no claim is made. */
  checked: boolean;
  held: number;
  agree: number;
  problems: string[];
}

/** Does what the broker holds agree with what our own records say is open? Pure function: positions come from the broker read, trades from our records. */
export function brokerMatch(trades: { id: number; ticker: string; status: string; qty: number }[], live: Pick<LiveState, "source" | "positions">): BrokerMatch {
  if (live.source !== "live") return { checked: false, held: 0, agree: 0, problems: [] };
  const ours = trades.filter((t) => t.status === "open" || t.status === "closing");
  const problems: string[] = [];
  let agree = 0;
  for (const t of ours) {
    const p = live.positions.find((x) => x.ticker.toUpperCase() === t.ticker.toUpperCase());
    if (!p) problems.push(`${t.ticker}: recorded as open but not held at the broker`);
    else if (Math.abs(p.qty - t.qty) > 1e-6) problems.push(`${t.ticker}: ${t.qty} shares recorded, ${p.qty} held at the broker`);
    else agree++;
  }
  // A buy that has just filled is still being recorded for a few seconds; that is not a difference.
  const inFlight = trades.filter((t) => t.status === "submitted" || t.status === "planned");
  for (const p of live.positions) if (!ours.some((t) => t.ticker.toUpperCase() === p.ticker.toUpperCase()) && !inFlight.some((t) => t.ticker.toUpperCase() === p.ticker.toUpperCase())) problems.push(`${p.ticker}: held at the broker but not in our open trades`);
  return { checked: true, held: live.positions.length, agree, problems };
}

export interface TradeView {
  id: number;
  ticker: string;
  company: string | null;
  status: string;
  qty: number;
  entryAt: string | null;
  entryPrice: number | null;
  exitAt: string | null;
  exitPrice: number | null;
  exitReason: string | null;
  exitBy: string | null;
  pnl: number | null;
  returnPct: number | null;
  reason: string;
  newsUrl: string | null;
  newsTitle: string | null;
  quote: string | null;
  eventType: string | null;
  sourceId: string | null;
  sourceName: string | null;
  score: number | null;
  conditionsVersion: number | null;
  note: string | null;
  createdAt: string;
  /** What happened when the news link was opened before the trade was planned. */
  entryOrderId: string | null;
  protectiveOrderId: string | null;
  exitOrderId: string | null;
  linkCheck: { ok: boolean; status: number | null; at: string | null; note: string | null; access: "open" | "blocked" | "unknown" } | null;
}

export interface SourceView {
  id: string;
  name: string;
  kind: string;
  trust: number;
  priorTrust: number;
  alpha: number;
  beta: number;
  itemsTotal: number;
  tradesClosed: number;
  wins: number;
  losses: number;
  lastFetchAt: string | null;
  lastFetchOk: boolean | null;
  lastError: string | null;
  enabled: boolean;
}

export interface TrustMove {
  ts: string;
  sourceId: string;
  sourceName: string;
  ticker: string | null;
  outcome: string;
  returnPct: number | null;
  trustBefore: number;
  trustAfter: number;
}

export interface CostDay {
  date: string;
  llmCalls: number;
  tokensIn: number;
  tokensOut: number;
  llmUsd: number;
  dataUsd: number;
  hostingUsd: number;
  totalUsd: number;
  totalInr: number;
}

export interface PlanView {
  tradeDate: string;
  status: string;
  summary: string | null;
  quiet: boolean;
  quietReason: string | null;
  chosen: { ticker: string; score: number; qty: number; notional: number }[];
  skipped: { ticker: string; title: string; score: number; why: string }[];
  reportSentAt: string | null;
}

export interface EmailView {
  id: number;
  direction: "in" | "out";
  kind: string;
  from: string | null;
  to: string | null;
  subject: string | null;
  bodyPreview: string;
  /** The whole message, up to 6,000 characters. */
  body: string;
  ts: string;
  status: string;
  authorized: boolean | null;
  intent: string | null;
  note: string | null;
}

export interface ConditionsView {
  version: number;
  effectiveFrom: string;
  summary: string;
  source: string;
  lines: string[];
}

export interface PaceView {
  completed: number;
  open: number;
  target: number;
  deadline: string;
  sessionsLeft: number;
  onTrack: boolean;
  pilotStart: string;
  pilotEnd: string;
}

export interface CurvePoint {
  ts: string;
  equity: number;
}

export interface HealthView {
  lastTickAt: string | null;
  lastIngestAt: string | null;
  lastReportAt: string | null;
  sourcesOk: number;
  sourcesTotal: number;
  alerts: string[];
}

export interface RiskView {
  /** Loss if every open position were sold at its stop, measured from what was paid. */
  worstCaseUsd: number;
  worstCasePct: number;
  cashPct: number;
  investedPct: number;
  largestTicker: string | null;
  largestPct: number;
  stopsWorking: number;
  positions: number;
  bySector: { sector: string; pct: number }[];
}

export interface KarthikView {
  risk: RiskView;
  live: LiveState;
  curve: CurvePoint[];
  pace: PaceView;
  trades: TradeView[];
  plans: PlanView[];
  sources: SourceView[];
  trustMoves: TrustMove[];
  conditions: ConditionsView[];
  emails: EmailView[];
  cost: CostDay[];
  audit: { ts: string; kind: string; message: string }[];
  health: HealthView;
}

export interface AnandView {
  live: LiveState;
  curve: CurvePoint[];
  pace: PaceView;
  headline: string;
  bestTrade: TradeView | null;
  worstTrade: TradeView | null;
  winRatePct: number | null;
  closedCount: number;
  recent: TradeView[];
}

export interface FamilyView {
  family: { id: string; name: string; contact: string; sharePct: number };
  live: LiveState;
  curve: CurvePoint[];
  /** The family's slice of the portfolio at its share percentage. Illustrative shares: the brief does not give them. */
  value: number;
  invested: number;
  pnl: number;
  pnlPct: number;
  dayChange: number;
  positions: { ticker: string; company: string | null; value: number; weightPct: number; pnl: number }[];
  recent: { ticker: string; summary: string; pnl: number | null; status: string; date: string }[];
  note: string;
}

const dateOnly = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

export function marketInfo(now: Date): MarketInfo {
  const c = marketClock(now);
  const label =
    c.session === "open" ? "US market open" : c.session === "pre" ? "Pre-market" : c.session === "after" ? "After hours" : c.tradingDay ? "US market closed" : "US market closed (non-trading day)";
  return { session: c.session, tradingDay: c.tradingDay, nyTime: fmtNy(now), istTime: fmtIst(now), minutesToChange: c.minutes, nextOpenIso: c.nextOpenUtc.toISOString(), label };
}

let liveCache: { q: Queryable; at: number; value: LiveState; refreshing: boolean } | null = null;

/**
 * Many open tabs must not each wait for the broker. A recent answer (under a minute old) is served at once and refreshed in
 * the background when it is older than 8 seconds; only the very first visit waits. (A caller that passes its own clock, such
 * as a test, always gets a fresh read.)
 */
export async function getLive(q: Queryable, now?: Date): Promise<LiveState> {
  if (now) return computeLive(q, now);
  const c = liveCache;
  if (c && c.q === q) {
    const age = Date.now() - c.at;
    if (age < 8_000) return c.value;
    if (age < 60_000) {
      if (!c.refreshing) {
        c.refreshing = true;
        void computeLive(q, new Date())
          .then((value) => { liveCache = { q, at: Date.now(), value, refreshing: false }; })
          .catch(() => { c.refreshing = false; });
      }
      return c.value;
    }
  }
  const value = await computeLive(q, new Date());
  liveCache = { q, at: Date.now(), value, refreshing: false };
  return value;
}

async function computeLive(q: Queryable, now: Date): Promise<LiveState> {
  const market = marketInfo(now);
  const open = await q.query<Row>("select id, ticker, company, qty, entry_at, entry_price, exit_by, stop_price, target_price from anchor.trades where status in ('open','closing') order by entry_at");
  const closedPnl = n((await q.query<{ s: number }>("select coalesce(sum(pnl),0) as s from anchor.trades where status = 'closed'"))[0]?.s);
  let source: LiveState["source"] = "live";
  let equity = START_EQUITY + closedPnl;
  let cash = START_EQUITY + closedPnl;
  let lastEquity = START_EQUITY;
  let prices: Record<string, { price: number | null; prevClose: number | null }> = {};
  const spyBase = (await q.query<Row>("select value from anchor.kv where key = 'spy_base'"))[0]?.value as { price?: number } | undefined;
  let brokerPositions: { symbol: string; qty: number; marketValue: number; currentPrice: number; unrealizedPl: number }[] = [];
  try {
    const b = getBroker();
    const [a, pos] = await Promise.all([b.account(), b.positions()]);
    equity = a.equity;
    cash = a.cash;
    lastEquity = a.lastEquity || START_EQUITY;
    brokerPositions = pos;
    const snaps = await b.snapshots([...new Set([...pos.map((p) => p.symbol), "SPY", "QQQ"])]);
    prices = Object.fromEntries(Object.entries(snaps).map(([k, v]) => [k, { price: v.price, prevClose: v.prevClose }]));
  } catch {
    source = "recorded";
    const last = (await q.query<Row>("select equity, cash from anchor.snapshots order by ts desc limit 1"))[0];
    if (last) {
      equity = n(last.equity);
      cash = n(last.cash);
    }
  }
  const positions: PositionView[] = brokerPositions.map((p) => {
    const t = open.find((o) => String(o.ticker).toUpperCase() === p.symbol.toUpperCase());
    const cost = t ? n(t.entry_price) * p.qty : p.marketValue - p.unrealizedPl;
    const exitBy = t ? dateOnly(t.exit_by) : null;
    return {
      tradeId: t ? n(t.id) : null,
      ticker: p.symbol,
      company: t?.company ? String(t.company) : null,
      qty: p.qty,
      price: p.currentPrice,
      value: p.marketValue,
      weightPct: equity > 0 ? (p.marketValue / equity) * 100 : 0,
      unrealizedPl: p.unrealizedPl,
      unrealizedPct: cost > 0 ? (p.unrealizedPl / cost) * 100 : 0,
      entryDate: t?.entry_at ? nyDate(new Date(iso(t.entry_at) as string)) : null,
      exitBy,
      tradingDaysLeft: exitBy ? Math.max(0, tradingDaysBetween(nyDate(now), exitBy)) : null,
      stopPrice: t ? nn(t.stop_price) : null,
      targetPrice: t ? nn(t.target_price) : null,
    };
  });
  const tape: TapeItem[] = [
    ...positions.map((p) => ({ symbol: p.ticker, price: p.price, changePct: prices[p.ticker]?.prevClose ? (p.price / (prices[p.ticker].prevClose as number) - 1) * 100 : null, kind: "position" as const })),
    ...["SPY", "QQQ"].filter((s) => prices[s]?.price).map((s) => ({ symbol: s, price: prices[s].price as number, changePct: prices[s].prevClose ? ((prices[s].price as number) / (prices[s].prevClose as number) - 1) * 100 : null, kind: "index" as const })),
  ];
  const totalPnl = equity - START_EQUITY;
  const dayChange = equity - lastEquity;
  return {
    asOf: now.toISOString(),
    source,
    market,
    equity,
    cash,
    invested: positions.reduce((s, p) => s + p.value, 0),
    dayChange,
    dayChangePct: lastEquity > 0 ? (dayChange / lastEquity) * 100 : 0,
    totalPnl,
    totalPnlPct: (totalPnl / START_EQUITY) * 100,
    positions,
    tape,
    spyPct: spyBase?.price && prices.SPY?.price ? ((prices.SPY.price as number) / spyBase.price - 1) * 100 : null,
  };
}

export async function getCurve(q: Queryable): Promise<CurvePoint[]> {
  const r = await q.query<Row>(
    `select ts, equity from (select ts, equity, row_number() over (partition by date_trunc('hour', ts), (extract(minute from ts)::int / 15) order by ts desc) rn from anchor.snapshots) s where rn = 1 order by ts limit 1500`,
  );
  return r.map((x) => ({ ts: iso(x.ts) as string, equity: n(x.equity) }));
}

const tradeFrom = (r: Row): TradeView => ({
  id: n(r.id),
  ticker: String(r.ticker),
  company: r.company ? String(r.company) : null,
  status: String(r.status),
  qty: n(r.qty),
  entryAt: iso(r.entry_at),
  entryPrice: nn(r.entry_price),
  exitAt: iso(r.exit_at),
  exitPrice: nn(r.exit_price),
  exitReason: (r.exit_reason as string) ?? null,
  exitBy: dateOnly(r.exit_by),
  pnl: nn(r.pnl),
  returnPct: nn(r.return_pct),
  reason: String(r.reason),
  newsUrl: (r.news_url as string) ?? null,
  newsTitle: (r.news_title as string) ?? null,
  quote: (r.quote as string) ?? null,
  eventType: (r.event_type as string) ?? null,
  sourceId: (r.source_id as string) ?? null,
  sourceName: (r.source_name as string) ?? null,
  score: nn(r.score),
  conditionsVersion: nn(r.conditions_version),
  note: (r.note as string) ?? null,
  createdAt: iso(r.created_at) as string,
  entryOrderId: (r.entry_order_id as string) ?? null,
  protectiveOrderId: (r.protective_order_id as string) ?? null,
  exitOrderId: (r.exit_order_id as string) ?? null,
  linkCheck: r.lc_at == null && r.lc_status == null ? null : { ok: Boolean(r.lc_ok), status: nn(r.lc_status), at: iso(r.lc_at), note: (r.lc_note as string) ?? null, access: r.lc_status == null ? "unknown" : [401, 403, 429, 999].includes(n(r.lc_status)) ? "blocked" : "open" },
});

export async function getTrades(q: Queryable, limit = 200): Promise<TradeView[]> {
  const r = await q.query<Row>("select t.*, s.name as source_name, ni.url_status as lc_status, ni.url_verified as lc_ok, ni.url_verified_at as lc_at, ni.verify_note as lc_note from anchor.trades t left join anchor.sources s on s.id = t.source_id left join anchor.news_items ni on ni.id = t.news_id order by coalesce(t.entry_at, t.created_at) desc, t.id desc limit $1", [limit]);
  return r.map(tradeFrom);
}

export async function getPace(q: Queryable, now = new Date()): Promise<PaceView> {
  const env = getEnv();
  const c = n((await q.query<{ c: number }>("select count(*)::int as c from anchor.trades where status = 'closed'"))[0]?.c);
  const o = n((await q.query<{ c: number }>("select count(*)::int as c from anchor.trades where status in ('open','closing','submitted')"))[0]?.c);
  const today = nyDate(now);
  // New entries are only added until 1 PM New York; after that, today no longer counts as a session that can add trades.
  const entriesClosed = nyParts(now).hh >= 13;
  const left = today > PACE_DEADLINE ? 0 : Math.max(0, tradingDaysBetween(today, PACE_DEADLINE) + (entriesClosed ? 0 : 1));
  const need = Math.max(0, TARGET_TRADES - c - o);
  return { completed: c, open: o, target: TARGET_TRADES, deadline: PACE_DEADLINE, sessionsLeft: left, onTrack: need === 0 || (left > 0 && need / left <= 3.5), pilotStart: env.pilotStart, pilotEnd: env.pilotEnd };
}

export async function getSources(q: Queryable): Promise<SourceView[]> {
  const r = await q.query<Row>(
    `select s.*, (select count(*) from anchor.trades t where t.source_id = s.id and t.status = 'closed') closed,
            (select count(*) from anchor.trades t where t.source_id = s.id and t.status = 'closed' and t.return_pct > 0.3) wins,
            (select count(*) from anchor.trades t where t.source_id = s.id and t.status = 'closed' and t.return_pct < -0.3) losses
     from anchor.sources s order by s.name`,
  );
  return r.map((s) => ({
    id: String(s.id), name: String(s.name), kind: String(s.kind), trust: trustOf(n(s.alpha), n(s.beta)), priorTrust: trustOf(n(s.prior_alpha), n(s.prior_beta)), alpha: n(s.alpha), beta: n(s.beta),
    itemsTotal: n(s.items_total), tradesClosed: n(s.closed), wins: n(s.wins), losses: n(s.losses), lastFetchAt: iso(s.last_fetch_at), lastFetchOk: s.last_fetch_ok == null ? null : Boolean(s.last_fetch_ok), lastError: (s.last_error as string) ?? null, enabled: Boolean(s.enabled),
  }));
}

export async function getTrustMoves(q: Queryable, limit = 40): Promise<TrustMove[]> {
  const r = await q.query<Row>("select l.*, s.name as source_name, t.ticker from anchor.source_trust_log l join anchor.sources s on s.id = l.source_id left join anchor.trades t on t.id = l.trade_id order by l.ts desc limit $1", [limit]);
  return r.map((x) => ({ ts: iso(x.ts) as string, sourceId: String(x.source_id), sourceName: String(x.source_name), ticker: (x.ticker as string) ?? null, outcome: String(x.outcome), returnPct: nn(x.return_pct), trustBefore: n(x.trust_before), trustAfter: n(x.trust_after) }));
}

/** Running cost per day. LLM cost is the sum of logged calls (an estimate at list price). Data feeds and hosting are free-tier ($0) and shown honestly as such. */
export async function getCost(q: Queryable): Promise<CostDay[]> {
  const r = await q.query<Row>(
    `select (ts at time zone 'America/New_York')::date as d, count(*)::int calls, coalesce(sum(prompt_tokens),0) tin, coalesce(sum(output_tokens + thought_tokens),0) tout, coalesce(sum(cost_usd),0) usd
     from anchor.llm_calls group by 1 order by 1 desc limit 14`,
  );
  const inr = 90;
  return r.map((x) => {
    const llm = n(x.usd);
    return { date: String(x.d instanceof Date ? x.d.toISOString().slice(0, 10) : x.d).slice(0, 10), llmCalls: n(x.calls), tokensIn: n(x.tin), tokensOut: n(x.tout), llmUsd: llm, dataUsd: 0, hostingUsd: 0, totalUsd: llm, totalInr: llm * inr };
  });
}

export async function getPlans(q: Queryable, limit = 8): Promise<PlanView[]> {
  const r = await q.query<Row>("select * from anchor.plans order by trade_date desc limit $1", [limit]);
  return r.map((p) => ({ tradeDate: String(dateOnly(p.trade_date)), status: String(p.status), summary: (p.summary as string) ?? null, quiet: Boolean(p.quiet), quietReason: (p.quiet_reason as string) ?? null, chosen: (p.chosen as PlanView["chosen"]) ?? [], skipped: (p.skipped as PlanView["skipped"]) ?? [], reportSentAt: iso(p.report_sent_at) }));
}

export async function getEmails(q: Queryable, limit = 60): Promise<EmailView[]> {
  // The public view lists only pilot mail: reports, replies, and anything a person sent to the committee address. Automatic
  // mail (Google account notices, bounces, the mailbox's own self-test) is never shown, and neither are other people's addresses.
  const r = await q.query<Row>("select * from anchor.emails where not (direction = 'in' and (note like 'Automatic or own message%' or subject ilike '%self-test%')) order by ts desc, id desc limit $1", [limit]);
  const tidy = (e: Row): string | null => {
    const note = (e.note as string) ?? null;
    return note && /smtp|greeting|response=|\b4\d\d[- .]\d|ECONN|timed? ?out/i.test(note) ? "The first delivery attempt failed (a temporary mail-server refusal); the system retried." : note;
  };
  // A first delivery attempt that failed and was then sent again is one email, not two.
  const sent = new Set(r.filter((e) => e.direction === "out" && e.status === "sent").map((e) => `${e.kind}|${e.subject}`));
  const shown = r.filter((e) => !(e.direction === "out" && e.status === "failed" && sent.has(`${e.kind}|${e.subject}`)));
  const own = getEnv().smtpUser.toLowerCase();
  const who = (a: unknown): string | null => (a == null ? null : String(a).toLowerCase() === own ? "Anchorline pilot desk" : (a as string));
  return shown.map((e) => ({ id: n(e.id), direction: e.direction as "in" | "out", kind: String(e.kind), from: who(e.from_addr), to: who(e.to_addr), subject: (e.subject as string) ?? null, bodyPreview: String(e.body ?? "").replace(/\s+/g, " ").slice(0, 400), body: String(e.body ?? "").replace(/\r\n/g, "\n").slice(0, 6000), ts: iso(e.ts) as string, status: String(e.status), authorized: e.authorized == null ? null : Boolean(e.authorized), intent: (e.intent as string) ?? null, note: tidy(e) }));
}

export async function getConditionsTimeline(q: Queryable): Promise<ConditionsView[]> {
  const r = await q.query<Row>("select version, effective_from, params, summary, source from anchor.conditions order by version desc limit 20");
  return r.map((c) => ({ version: n(c.version), effectiveFrom: iso(c.effective_from) as string, summary: String(c.summary), source: String(c.source), lines: describeConditions(c.params as never) }));
}

export async function getHealth(q: Queryable, at: Date = new Date()): Promise<HealthView> {
  const kv = async (k: string): Promise<string | null> => iso((await q.query<Row>("select updated_at from anchor.kv where key = $1", [k]))[0]?.updated_at);
  const src = await q.query<Row>("select last_fetch_ok from anchor.sources where enabled = true");
  const alerts: string[] = [];
  const lastTick = await kv("last_tick");
  if (lastTick && Date.now() - new Date(lastTick).getTime() > 10 * 60_000) alerts.push("The scheduler has not run for more than 10 minutes.");
  const ok = src.filter((s) => s.last_fetch_ok === true).length;
  const lastIngest = await kv("last_ingest");
  if (lastIngest && Date.now() - new Date(lastIngest).getTime() > 30 * 60_000) alerts.push("News ingestion has not completed for more than 30 minutes.");
  if (src.length > 0 && ok === 0) alerts.push("None of the news sources answered on the last pass.");
  const planErr = (await q.query<Row>("select value, updated_at from anchor.kv where key = 'plan_error'"))[0];
  if (planErr && Date.now() - new Date(iso(planErr.updated_at) as string).getTime() < 3 * 3600_000) alerts.push("Today's plan could not be built yet; it is retried every minute.");
  const failed = n((await q.query<{ c: number }>("select count(*)::int c from anchor.trades where status = 'failed' and updated_at > now() - interval '24 hours'"))[0]?.c);
  if (failed > 0) alerts.push(`${failed} order${failed > 1 ? "s were" : " was"} refused by the broker in the last 24 hours; see the audit log.`);
  const stuck = n((await q.query<{ c: number }>("select count(*)::int c from anchor.trades where status = 'submitted' and updated_at < now() - interval '15 minutes'"))[0]?.c);
  if (stuck > 0) alerts.push(`${stuck} buy order${stuck > 1 ? "s have" : " has"} not filled for over 15 minutes.`);
  const nowNy = nyParts(at);
  const today = nyDate(at);
  const minute = nowNy.hh * 60 + nowNy.mm;
  const inPilot = isTradingDay(today) && today >= getEnv().pilotStart && today <= getEnv().pilotEnd;
  if (inPilot && minute >= 8 * 60 + 45 && nowNy.hh < 20) {
    const sent = (await q.query<Row>("select report_sent_at from anchor.plans where trade_date = $1", [today]))[0]?.report_sent_at;
    if (!sent) alerts.push("Today's daily report has not been sent yet.");
  }
  // Built-in self-check: the day's run of events, each checked at the time it should have happened.
  if (inPilot) {
    const count = async (sql: string, params: unknown[] = []): Promise<number> => n((await q.query<{ c: number }>(sql, params))[0]?.c);
    if (minute >= 8 * 60 + 50 && minute < 16 * 60 && (await count("select count(*)::int c from anchor.plans where trade_date = $1", [today])) === 0) alerts.push("No plan exists for today (not even a quiet-day plan).");
    // The review was added on 16 Dec, so the first day it can be expected is that day.
    if (today >= "2026-12-16" && minute >= 9 * 60 + 40 && minute < 16 * 60 && (await count("select count(*)::int c from anchor.job_runs where job = 'preopen' and key = $1 and finished_at is not null", [today])) === 0) alerts.push("The 9:20 AM pre-open review has not run today.");
    if (minute >= 9 * 60 + 50 && minute < 16 * 60) {
      const left = await count("select count(*)::int c from anchor.trades t join anchor.plans p on p.id = t.plan_id where t.status = 'planned' and p.trade_date = $1", [today]);
      if (left > 0) alerts.push(`${left} planned trade${left > 1 ? "s were" : " was"} not sent at the open and ${left > 1 ? "are" : "is"} still waiting.`);
    }
    if (minute >= 9 * 60 + 55 && minute < 16 * 60) {
      const bare = await count("select count(*)::int c from anchor.trades where status = 'open' and protective_order_id is null");
      if (bare > 0) alerts.push(`${bare} open position${bare > 1 ? "s have" : " has"} no resting stop at the broker yet (it is placed again every minute).`);
    }
  }
  const maxHold = (await currentConditions(q, at)).params.maxHoldTradingDays;
  const openRows = await q.query<Row>("select ticker, entry_at from anchor.trades where status in ('open','closing') and entry_at is not null");
  const over = openRows.filter((r) => tradingDaysBetween(nyDate(new Date(iso(r.entry_at) as string)), today) + 1 > maxHold && !(minute < 9 * 60 + 30));
  if (over.length > 0) alerts.push(`${over.map((r) => String(r.ticker)).join(", ")} ${over.length > 1 ? "have" : "has"} been held longer than ${maxHold} trading days.`);
  return { lastTickAt: lastTick, lastIngestAt: await kv("last_ingest"), lastReportAt: iso((await q.query<Row>("select max(report_sent_at) as t from anchor.plans"))[0]?.t), sourcesOk: ok, sourcesTotal: src.length, alerts };
}

export async function getAudit(q: Queryable, limit = 80): Promise<{ ts: string; kind: string; message: string }[]> {
  const r = await q.query<Row>("select ts, kind, message from anchor.audit order by id desc limit $1", [limit]);
  return r.map((a) => ({ ts: iso(a.ts) as string, kind: String(a.kind), message: String(a.message) }));
}

/** Adds the live reading as the last point, so the chart and the headline figure agree to the minute. */
export function withLive(curve: CurvePoint[], live: Pick<LiveState, "source" | "asOf" | "equity">): CurvePoint[] {
  if (live.source !== "live" || !(live.equity > 0)) return curve;
  const last = curve[curve.length - 1];
  if (last && new Date(last.ts).getTime() >= new Date(live.asOf).getTime()) return curve;
  return [...curve, { ts: live.asOf, equity: live.equity }];
}

async function computeRisk(q: Queryable, live: LiveState): Promise<RiskView> {
  const rows = await q.query<Row>("select t.ticker, t.qty, t.entry_price, t.stop_price, t.protective_order_id, e.sector from anchor.trades t left join anchor.events e on e.id = t.event_id where t.status in ('open','closing')");
  let worst = 0;
  let stops = 0;
  const sectors = new Map<string, number>();
  for (const r of rows) {
    const qty = n(r.qty);
    const entry = nn(r.entry_price);
    const stop = nn(r.stop_price);
    if (entry != null && stop != null) worst += Math.max(0, qty * (entry - stop));
    if (r.protective_order_id) stops++;
    const pos = live.positions.find((p) => p.ticker.toUpperCase() === String(r.ticker).toUpperCase());
    const sec = (r.sector as string | null)?.trim() || "unknown";
    sectors.set(sec, (sectors.get(sec) ?? 0) + (pos?.weightPct ?? 0));
  }
  const largest = [...live.positions].sort((a, b) => b.weightPct - a.weightPct)[0];
  const cashPct = live.equity > 0 ? (live.cash / live.equity) * 100 : 100;
  return {
    worstCaseUsd: worst,
    worstCasePct: live.equity > 0 ? (worst / live.equity) * 100 : 0,
    cashPct,
    investedPct: 100 - cashPct,
    largestTicker: largest?.ticker ?? null,
    largestPct: largest?.weightPct ?? 0,
    stopsWorking: stops,
    positions: rows.length,
    bySector: [...sectors.entries()].map(([sector, pct]) => ({ sector, pct })).sort((a, b) => b.pct - a.pct),
  };
}

async function computeKarthikView(q: Queryable, now = new Date()): Promise<KarthikView> {
  const [live, curve, pace, trades, plans, sources, trustMoves, conditions, emails, cost, audit, health] = await Promise.all([
    getLive(q, now), getCurve(q), getPace(q, now), getTrades(q), getPlans(q), getSources(q), getTrustMoves(q), getConditionsTimeline(q), getEmails(q), getCost(q), getAudit(q), getHealth(q),
  ]);
  const risk = await computeRisk(q, live);
  return { risk, live, curve: withLive(curve, live), pace, trades, plans, sources, trustMoves, conditions, emails, cost, audit, health };
}

async function computeAnandView(q: Queryable, now = new Date()): Promise<AnandView> {
  const [live, curve, pace, trades] = await Promise.all([getLive(q, now), getCurve(q), getPace(q, now), getTrades(q, 100)]);
  const closed = trades.filter((t) => t.status === "closed" && t.returnPct != null);
  const best = [...closed].sort((a, b) => (b.returnPct ?? 0) - (a.returnPct ?? 0))[0] ?? null;
  const worst = [...closed].sort((a, b) => (a.returnPct ?? 0) - (b.returnPct ?? 0))[0] ?? null;
  const wins = closed.filter((t) => (t.returnPct ?? 0) > 0).length;
  const up = live.totalPnl >= 0;
  const headline = `The pilot portfolio is ${up ? "up" : "down"} ${Math.abs(live.totalPnlPct).toFixed(2)}% since the start ($${Math.abs(live.totalPnl).toLocaleString("en-US", { maximumFractionDigits: 0 })} ${up ? "ahead" : "behind"}), with ${pace.completed} trades completed and ${pace.open} open.`;
  return { live, curve: withLive(curve, live), pace, headline, bestTrade: best, worstTrade: worst, winRatePct: closed.length ? (wins / closed.length) * 100 : null, closedCount: closed.length, recent: trades.slice(0, 12) };
}

async function computeFamilyView(q: Queryable, token: string, now = new Date()): Promise<FamilyView | null> {
  const f = (await q.query<Row>("select * from anchor.families where token = $1", [token]))[0];
  if (!f) return null;
  const share = n(f.share_pct) / 100;
  const [live, curve, trades] = await Promise.all([getLive(q, now), getCurve(q), getTrades(q, 60)]);
  const recent = trades.slice(0, 8).map((t) => ({
    ticker: t.ticker,
    summary: t.status === "closed" ? `Bought and sold ${t.ticker}: ${t.returnPct != null && t.returnPct >= 0 ? "gain" : "loss"} of ${Math.abs(t.returnPct ?? 0).toFixed(2)}%` : t.status === "open" || t.status === "closing" ? `Holding ${t.ticker}` : `${t.ticker}: ${t.status}`,
    pnl: t.pnl != null ? t.pnl * share : null,
    status: t.status,
    date: (t.exitAt ?? t.entryAt ?? t.createdAt).slice(0, 10),
  }));
  return {
    family: { id: String(f.id), name: String(f.name), contact: String(f.contact), sharePct: n(f.share_pct) },
    live,
    curve: withLive(curve, live).map((c) => ({ ts: c.ts, equity: c.equity * share })),
    value: live.equity * share,
    invested: live.invested * share,
    pnl: live.totalPnl * share,
    pnlPct: live.totalPnlPct,
    dayChange: live.dayChange * share,
    positions: live.positions.map((p) => ({ ticker: p.ticker, company: p.company, value: p.value * share, weightPct: p.weightPct, pnl: p.unrealizedPl * share })),
    recent,
    note: "Each family owns a fixed share of the practice portfolio. The shares shown are illustrative for this pilot, because the brief does not give them.",
  };
}

export async function getFamilyDirectory(q: Queryable): Promise<{ id: string; name: string; sharePct: number; token: string }[]> {
  const r = await q.query<Row>("select id, name, share_pct, token from anchor.families order by id");
  return r.map((f) => ({ id: String(f.id), name: String(f.name), sharePct: n(f.share_pct), token: String(f.token) }));
}

// ---- Short-lived shared cache for the three role views: visitors get an instant answer, refreshed in the background.
const viewCache = new Map<string, { q: Queryable; at: number; value: unknown; refreshing: boolean }>();
async function cached<T>(key: string, q: Queryable, now: Date | undefined, compute: (at: Date) => Promise<T>): Promise<T> {
  if (now) return compute(now); // a caller that supplies its own clock (a test) always gets a fresh read
  const c = viewCache.get(key);
  if (c && c.q === q) {
    const age = Date.now() - c.at;
    if (age < 6_000) return c.value as T;
    if (age < 90_000) {
      if (!c.refreshing) {
        c.refreshing = true;
        void compute(new Date())
          .then((value) => viewCache.set(key, { q, at: Date.now(), value, refreshing: false }))
          .catch(() => { c.refreshing = false; });
      }
      return c.value as T;
    }
  }
  const value = await compute(new Date());
  if (viewCache.size > 60) viewCache.clear(); // random family tokens must not grow the cache without bound
  viewCache.set(key, { q, at: Date.now(), value, refreshing: false });
  return value;
}

export const getKarthikView = (q: Queryable, now?: Date): Promise<KarthikView> => cached("karthik", q, now, (at) => computeKarthikView(q, at));
export const getAnandView = (q: Queryable, now?: Date): Promise<AnandView> => cached("anand", q, now, (at) => computeAnandView(q, at));
export const getFamilyView = (q: Queryable, token: string, now?: Date): Promise<FamilyView | null> => cached(`family:${token}`, q, now, (at) => computeFamilyView(q, token, at));
