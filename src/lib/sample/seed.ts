/**
 * DEVELOPMENT SAMPLE DATA. Never used in production.
 * Active only when SAMPLE_DATA=1, NODE_ENV is not "production", VERCEL is not set and no DATABASE_URL is configured
 * (so it can never write into a real database). Every row is marked as sample and uses example.com links.
 */
import type { Db, Queryable } from "../db/port";
import { kvSet, saveConditions, seed } from "../store";
import { INITIAL_CONDITIONS } from "../strategy/conditions";
import { addTradingDays, isTradingDay, nyDate, nyWallToUtc, prevTradingDay } from "../time";

export function isSampleMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SAMPLE_DATA === "1" && env.NODE_ENV !== "production" && !env.VERCEL && !(env.DATABASE_URL ?? "").trim();
}

export const SAMPLE_START_EQUITY = 100_000;

interface ClosedDef {
  ticker: string; company: string; source: string; eventType: string; score: number; qty: number; entry: number; exit: number;
  entryBack: number; exitBack: number; exitReason: "take_profit" | "stop_loss" | "time_limit";
  title: string; quote: string; reason: string;
}
interface OpenDef {
  ticker: string; company: string; source: string; eventType: string; score: number; qty: number; entry: number; base: number; prevClose: number;
  entryBack: number; title: string; quote: string; reason: string; version: number;
}
interface NotTakenDef {
  ticker: string; company: string; source: string; eventType: string; score: number; status: "cancelled" | "failed"; entryBack: number;
  title: string; quote: string; reason: string; note: string;
}

export const SAMPLE_CLOSED: ClosedDef[] = [
  { ticker: "AMD", company: "Advanced Micro Devices", source: "alpaca_news", eventType: "guidance_raise", score: 0.62, qty: 28, entry: 168.2, exit: 176.61, entryBack: 4, exitBack: 3, exitReason: "take_profit",
    title: "SAMPLE: Chipmaker lifts full-year outlook on data-centre demand", quote: "We now expect full-year revenue to be meaningfully above our prior range.",
    reason: "The company raised its full-year outlook, which is one of the more reliable positive signals. The wire is a source we trust at an average level and the move had not yet fully priced in at the open." },
  { ticker: "JPM", company: "JPMorgan Chase", source: "businesswire", eventType: "buyback", score: 0.44, qty: 20, entry: 238.1, exit: 239.55, entryBack: 4, exitBack: 1, exitReason: "time_limit",
    title: "SAMPLE: Bank board approves larger share repurchase programme", quote: "The Board has authorised a new repurchase programme of up to the stated amount.",
    reason: "A larger buyback supports the share price, but banks are slow movers. We took a standard-size position and gave it the three trading days the rules allow." },
  { ticker: "LLY", company: "Eli Lilly", source: "prnewswire", eventType: "fda_approval", score: 0.51, qty: 6, entry: 812.4, exit: 783.97, entryBack: 4, exitBack: 4, exitReason: "stop_loss",
    title: "SAMPLE: Regulator clears new indication for lead therapy", quote: "The approval expands the eligible patient population for the therapy.",
    reason: "A regulatory approval for a large drugmaker. The headline was positive, but the stock opened higher and faded. The stop-loss protected the portfolio the same day." },
  { ticker: "MSFT", company: "Microsoft", source: "alpaca_news", eventType: "contract_win", score: 0.57, qty: 10, entry: 441.3, exit: 463.37, entryBack: 4, exitBack: 2, exitReason: "take_profit",
    title: "SAMPLE: Cloud giant wins multi-year government contract", quote: "The agreement covers cloud and AI services across multiple agencies for five years.",
    reason: "A large multi-year contract win. Revenue visibility improves and the price reacted steadily over two sessions until it reached the profit target." },
  { ticker: "PFE", company: "Pfizer", source: "yahoo_finance", eventType: "analyst_upgrade", score: 0.36, qty: 160, entry: 27.85, exit: 27.62, entryBack: 4, exitBack: 1, exitReason: "time_limit",
    title: "SAMPLE: Broker upgrades drugmaker to Buy, raises price target", quote: "We upgrade to Buy on improving pipeline visibility and a cheap valuation.",
    reason: "An analyst upgrade is a weaker signal on its own, so the score was just above the minimum. The price barely moved and we sold on the last allowed day." },
  { ticker: "COST", company: "Costco Wholesale", source: "yahoo_finance", eventType: "earnings_beat", score: 0.48, qty: 5, entry: 956.2, exit: 921.54, entryBack: 2, exitBack: 1, exitReason: "stop_loss",
    title: "SAMPLE: Retailer posts quarterly results ahead of estimates", quote: "Comparable sales rose faster than analysts had forecast for the quarter.",
    reason: "Results ahead of expectations, but the stock was already near a high. It reversed during the session and hit the stop. A small, controlled loss." },
  { ticker: "XOM", company: "Exxon Mobil", source: "sec_edgar", eventType: "contract_win", score: 0.53, qty: 38, entry: 118.4, exit: 124.32, entryBack: 2, exitBack: 0, exitReason: "take_profit",
    title: "SAMPLE: Energy major signs long-term supply agreement", quote: "The company entered a long-term agreement to supply a major buyer.",
    reason: "A long-term supply agreement filed with the regulator, a primary source. The price rose across two sessions and reached the profit target." },
];

export const SAMPLE_OPEN: OpenDef[] = [
  { ticker: "UNH", company: "UnitedHealth Group", source: "alpaca_news", eventType: "guidance_raise", score: 0.49, qty: 14, entry: 321.5, base: 318.6, prevClose: 320.4, entryBack: 2, version: 1,
    title: "SAMPLE: Health insurer reaffirms and raises margin outlook", quote: "We are raising our expectation for the full-year medical margin.",
    reason: "A raised margin outlook for a large insurer. The position is slightly below our entry, well inside the stop, and has one trading day left before it must be sold." },
  { ticker: "NVDA", company: "NVIDIA", source: "businesswire", eventType: "partnership", score: 0.58, qty: 24, entry: 181.2, base: 183.05, prevClose: 181.9, entryBack: 1, version: 2,
    title: "SAMPLE: Chip designer and cloud provider announce expanded partnership", quote: "The expanded partnership will bring the next platform to customers earlier.",
    reason: "A strategic partnership with a major cloud buyer. The score is among the highest this week and sizing stays inside the 4% target set in conditions version 2." },
  { ticker: "CRM", company: "Salesforce", source: "prnewswire", eventType: "product_launch", score: 0.41, qty: 18, entry: 239.8, base: 241.15, prevClose: 238.5, entryBack: 0, version: 2,
    title: "SAMPLE: Software company launches new AI agent platform", quote: "The platform is generally available today to all enterprise customers.",
    reason: "A product launch with clear commercial reach. Today's entry, with the full three trading days still ahead." },
];

export const SAMPLE_NOT_TAKEN: NotTakenDef[] = [
  { ticker: "TSLA", company: "Tesla", source: "alpaca_news", eventType: "other_positive", score: 0.34, status: "cancelled", entryBack: 2,
    title: "SAMPLE: Carmaker reports record deliveries in a key region", quote: "Deliveries in the region reached a record for the quarter.",
    reason: "Positive delivery news, but the stock gapped well above the reference price at the open.",
    note: "Order cancelled: the price moved more than the allowed band above our reference before it could fill." },
  { ticker: "SMCI", company: "Super Micro Computer", source: "yahoo_finance", eventType: "contract_win", score: 0.39, status: "failed", entryBack: 1,
    title: "SAMPLE: Server maker wins large rack order", quote: "The customer placed a large multi-quarter order.",
    reason: "A large order, but the broker refused it.",
    note: "Broker rejected the order: the asset was not tradable at that moment. Nothing was bought." },
];

const r2 = (v: number): number => Math.round(v * 100) / 100;
const pnlOf = (c: ClosedDef): number => r2((c.exit - c.entry) * c.qty);

/** Realised profit and loss from the closed sample trades. Fixed numbers, independent of the calendar. */
export const SAMPLE_REALIZED = r2(SAMPLE_CLOSED.reduce((a, c) => a + pnlOf(c), 0));
const realizedBeforeToday = (): number => r2(SAMPLE_CLOSED.filter((c) => c.exitBack > 0).reduce((a, c) => a + pnlOf(c), 0));

export const sampleCash = (): number => r2(SAMPLE_START_EQUITY + SAMPLE_REALIZED - SAMPLE_OPEN.reduce((a, o) => a + o.entry * o.qty, 0));
export const sampleEquityAtBase = (): number => r2(sampleCash() + SAMPLE_OPEN.reduce((a, o) => a + o.base * o.qty, 0));
/** Equity at the previous close: realised before today plus open positions marked at the previous close (entered today: at cost). */
export const sampleLastEquity = (): number =>
  r2(SAMPLE_START_EQUITY + realizedBeforeToday() + SAMPLE_OPEN.reduce((a, o) => a + (o.entryBack === 0 ? 0 : (o.prevClose - o.entry) * o.qty), 0));

function rng(seedValue: number): () => number {
  let a = seedValue >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The latest trading day whose first half hour is over, so sample timestamps are never in the future. */
function anchorDay(now: Date): string {
  const d = nyDate(now);
  if (isTradingDay(d) && now.getTime() >= nyWallToUtc(d, 10, 0).getTime()) return d;
  return prevTradingDay(d);
}

const g = globalThis as unknown as { __anchorSampleSeed?: Promise<void> };

/** Seeds once per process, and only for an in-memory development database. */
export function ensureSampleSeed(db: Db): Promise<void> {
  if (!isSampleMode() || db.kind !== "pglite") return Promise.resolve();
  if (!g.__anchorSampleSeed) {
    g.__anchorSampleSeed = seedSample(db).then(
      () => undefined,
      (e) => {
        g.__anchorSampleSeed = undefined;
        throw e;
      },
    );
  }
  return g.__anchorSampleSeed;
}

export async function seedSample(db: Db, now = new Date()): Promise<{ trades: number; snapshots: number; plans: number; emails: number }> {
  if (!isSampleMode()) throw new Error("Sample data is disabled (needs SAMPLE_DATA=1, not production, no DATABASE_URL).");
  if (db.kind !== "pglite") throw new Error("Sample data is only ever written to an in-memory development database.");
  await seed(db);
  if ((await db.query("select 1 from anchor.trades limit 1")).length > 0) return { trades: 0, snapshots: 0, plans: 0, emails: 0 };

  const D0 = anchorDay(now);
  const day = (back: number): string => (back === 0 ? D0 : addTradingDays(D0, -back));
  const at = (back: number, hh: number, mm = 0): string => nyWallToUtc(day(back), hh, mm).toISOString();
  const counts = { trades: 0, snapshots: 0, plans: 0, emails: 0 };

  await db.tx(async (q: Queryable) => {
    // ---------- emails first (conditions v2 points at one) ----------
    const karthik = "karthik@example.com";
    const desk = "pilot-desk@example.com";
    const emailIns = async (e: { direction: "in" | "out"; kind: string; from: string; to: string; subject: string; body: string; ts: string; status: string; authorized?: boolean | null; intent?: string | null; note?: string | null }): Promise<number> => {
      const r = await q.query<{ id: number }>(
        "insert into anchor.emails (direction, kind, message_id, from_addr, to_addr, subject, body, ts, status, authorized, intent, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id",
        [e.direction, e.kind, `sample-${counts.emails + 1}@example.com`, e.from, e.to, e.subject, e.body, e.ts, e.status, e.authorized ?? null, e.intent ?? null, e.note ?? null],
      );
      counts.emails++;
      return Number(r[0].id);
    };
    for (const back of [4, 3, 2, 1]) {
      await emailIns({ direction: "out", kind: "daily_report", from: desk, to: karthik, subject: `Anchorline Pilot Desk: daily report for ${day(back)} (sample)`, ts: at(back, 16, 32), status: "sent",
        body: back === 3
          ? "SAMPLE DATA. Today we did not trade. Fourteen headlines were read and none reached the minimum score, so the cash stayed in cash. Open positions: none. Total portfolio change since the start is shown on the dashboard."
          : "SAMPLE DATA. Today the desk read the morning news, placed the orders listed on the dashboard and applied the three-day exit rule. Each trade has its reason and a link to the news behind it." });
    }
    const reqId = await emailIn(emailIns, karthik, desk, at(2, 18, 10));
    await emailIns({ direction: "in", kind: "change_request", from: "someone@example.net", to: desk, subject: "Buy everything in one stock", body: "SAMPLE DATA. Put the whole portfolio into one stock right now.", ts: at(1, 7, 20), status: "rejected", authorized: false, intent: null, note: "Sender is not the authorised address; nothing was changed." });
    await emailIns({ direction: "out", kind: "reply", from: desk, to: karthik, subject: "Re: Smaller positions, no energy (sample)", body: "SAMPLE DATA. Done. From the next session new positions are about 4% each and energy stocks are excluded. This is now conditions version 2. The 10% single-stock cap and the 3-day exit rule are unchanged.", ts: at(2, 18, 12), status: "sent" });

    // ---------- conditions v2 (from email) ----------
    const v2 = { ...INITIAL_CONDITIONS, entryPositionPct: 4, excludedSectors: ["Energy"], notes: [...INITIAL_CONDITIONS.notes, "Version 2 (sample): smaller positions and no energy stocks, as asked by email."] };
    await saveConditions(q, v2, "Sample: new positions about 4% each, energy stocks excluded (from Karthik's email).", "email", reqId, new Date(at(1, 9, 0)));

    // ---------- plans ----------
    const planIds: Record<number, number> = {};
    const planDef = (back: number): { status: string; quiet: boolean; summary: string; quietReason: string | null; chosen: unknown[]; skipped: unknown[] } => {
      const chosen = [...SAMPLE_CLOSED.filter((c) => c.entryBack === back), ...SAMPLE_OPEN.filter((o) => o.entryBack === back)].map((t) => ({ ticker: t.ticker, score: t.score, qty: t.qty, notional: r2(t.entry * t.qty) }));
      const nt = SAMPLE_NOT_TAKEN.filter((x) => x.entryBack === back).map((x) => ({ ticker: x.ticker, score: x.score, qty: 0, notional: 0 }));
      if (back === 3) {
        return { status: "quiet", quiet: true, summary: "Quiet day: no headline cleared the bar, so no trades.",
          quietReason: "Fourteen headlines were read. The best candidate scored 0.24 against a minimum of 0.30, and the rest were old news or from low-trust sources. Not trading is a valid result, and the cash stayed in cash.",
          chosen: [], skipped: [
            { ticker: "INTC", title: "SAMPLE: Chipmaker names new head of manufacturing", score: 0.24, why: "Score 0.24 is below the 0.30 minimum." },
            { ticker: "T", title: "SAMPLE: Carrier reiterates dividend", score: 0.19, why: "A reiterated dividend is not new information." },
            { ticker: "BA", title: "SAMPLE: Aerospace group in talks with supplier", score: 0.15, why: "Unconfirmed report, source trust too low." },
          ] };
      }
      return { status: "done", quiet: false, summary: `Bought ${chosen.length} stock${chosen.length === 1 ? "" : "s"}${nt.length ? `; ${nt.length} order${nt.length === 1 ? "" : "s"} did not go through` : ""}. Each purchase sized from cash, none above the 10% cap.`,
        quietReason: null, chosen: [...chosen, ...nt].filter((c) => (c as { qty: number }).qty > 0),
        skipped: [
          { ticker: "GOOGL", title: "SAMPLE: Search group expands cloud partnership", score: 0.27, why: "Score 0.27 is below the 0.30 minimum." },
          { ticker: "WFC", title: "SAMPLE: Bank announces cost programme", score: 0.33, why: "Skipped: the maximum number of new trades for the day was already reached." },
          ...nt.map((x) => ({ ticker: x.ticker, title: SAMPLE_NOT_TAKEN.find((y) => y.ticker === x.ticker)?.title ?? "", score: x.score, why: SAMPLE_NOT_TAKEN.find((y) => y.ticker === x.ticker)?.note ?? "" })),
        ] };
    };
    for (const back of [4, 3, 2, 1, 0]) {
      const p = planDef(back);
      const r = await q.query<{ id: number }>(
        `insert into anchor.plans (trade_date, created_at, status, conditions_version, summary, quiet, quiet_reason, candidates, chosen, skipped, report_sent_at)
         values ($1,$2,$3,$4,$5,$6,$7,'[]'::jsonb,$8::jsonb,$9::jsonb,$10) returning id`,
        [day(back), at(back, 9, 5), p.status, back <= 1 ? 2 : 1, p.summary, p.quiet, p.quietReason, JSON.stringify(p.chosen), JSON.stringify(p.skipped), back === 0 ? null : at(back, 16, 32)],
      );
      planIds[back] = Number(r[0].id);
      counts.plans++;
    }

    // ---------- trades ----------
    const tradeIns = async (v: unknown[]): Promise<number> => {
      const r = await q.query<{ id: number }>(
        `insert into anchor.trades (ticker, plan_id, source_id, status, qty, planned_notional, ref_price, reason, conviction, score, entry_at, entry_price, stop_price, target_price, exit_by, exit_at, exit_price, exit_reason, pnl, return_pct, conditions_version, learned, note, company, event_type, news_url, news_title, quote, created_at, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$29) returning id`,
        v,
      );
      counts.trades++;
      return Number(r[0].id);
    };
    const url = (t: string, i: number): string => `https://example.com/sample-news/${t.toLowerCase()}-${i}`;
    const closedIds: { id: number; def: ClosedDef; exitAt: string }[] = [];
    let i = 1;
    for (const c of SAMPLE_CLOSED) {
      const exitAt = at(c.exitBack, c.exitBack === 0 ? 9 : 15, c.exitBack === 0 ? 50 : 50);
      const ret = Math.round((c.exit / c.entry - 1) * 100000) / 1000;
      const id = await tradeIns([c.ticker, planIds[c.entryBack], c.source, "closed", c.qty, r2(c.entry * c.qty), c.entry, c.reason, 0.6, c.score, at(c.entryBack, 9, 35), c.entry, r2(c.entry * 0.965), r2(c.entry * 1.05),
        addTradingDays(day(c.entryBack), 3), exitAt, c.exit, c.exitReason, pnlOf(c), ret, c.entryBack <= 1 ? 2 : 1, true, "Sample trade, not real.", c.company, c.eventType, url(c.ticker, i++), c.title, c.quote, at(c.entryBack, 9, 15)]);
      closedIds.push({ id, def: c, exitAt });
    }
    for (const o of SAMPLE_OPEN) {
      await tradeIns([o.ticker, planIds[o.entryBack], o.source, "open", o.qty, r2(o.entry * o.qty), o.entry, o.reason, 0.6, o.score, at(o.entryBack, 9, 35), o.entry, r2(o.entry * 0.965), r2(o.entry * 1.05),
        addTradingDays(day(o.entryBack), 3), null, null, null, null, null, o.version, false, "Sample open position, not real.", o.company, o.eventType, url(o.ticker, i++), o.title, o.quote, at(o.entryBack, 9, 15)]);
    }
    for (const x of SAMPLE_NOT_TAKEN) {
      await tradeIns([x.ticker, planIds[x.entryBack], x.source, x.status, 0, null, null, x.reason, 0.4, x.score, null, null, null, null, null, null, null, null, null, null, x.entryBack <= 1 ? 2 : 1, false, x.note, x.company, x.eventType, url(x.ticker, i++), x.title, x.quote, at(x.entryBack, 9, 20)]);
    }

    // ---------- source trust ----------
    for (const { id, def, exitAt } of closedIds.sort((a, b) => a.exitAt.localeCompare(b.exitAt))) {
      const s = (await q.query<{ alpha: string; beta: string }>("select alpha, beta from anchor.sources where id = $1", [def.source]))[0];
      const a0 = Number(s.alpha), b0 = Number(s.beta);
      const ret = (def.exit / def.entry - 1) * 100;
      const outcome = ret > 0.3 ? "win" : ret < -0.3 ? "loss" : "flat";
      const a1 = a0 + (outcome === "win" ? 1 : 0), b1 = b0 + (outcome === "loss" ? 1 : 0);
      await q.query("update anchor.sources set alpha = $2, beta = $3 where id = $1", [def.source, a1, b1]);
      await q.query(
        "insert into anchor.source_trust_log (ts, source_id, trade_id, outcome, return_pct, alpha_before, beta_before, alpha_after, beta_after, trust_before, trust_after, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
        [exitAt, def.source, id, outcome, Math.round(ret * 1000) / 1000, a0, b0, a1, b1, a0 / (a0 + b0), a1 / (a1 + b1), "Sample"],
      );
    }
    const fetchAt = new Date(now.getTime() - 3 * 60_000).toISOString();
    await q.query("update anchor.sources set last_fetch_at = $1, last_fetch_ok = true, items_total = 40 + (length(id) * 13)", [fetchAt]);
    await q.query("update anchor.sources set last_fetch_ok = false, last_error = 'HTTP 429 from finance.yahoo.com (sample)' where id = 'yahoo_finance'");

    // ---------- equity snapshots ----------
    const rand = rng(20261215);
    const endEquity = sampleEquityAtBase();
    const prevClose = sampleLastEquity();
    const sessions = [4, 3, 2, 1, 0];
    const closes: Record<number, number> = {};
    sessions.slice(0, 4).forEach((b, k) => { closes[b] = SAMPLE_START_EQUITY + (prevClose - SAMPLE_START_EQUITY) * ((k + 1) / 4) + (k < 3 ? (rand() - 0.5) * 240 : 0); });
    closes[0] = endEquity;
    let prev = SAMPLE_START_EQUITY;
    const snapIns = async (ts: string, eq: number): Promise<void> => {
      const invested = SAMPLE_OPEN.reduce((a, o) => a + o.base * o.qty, 0);
      await q.query("insert into anchor.snapshots (ts, equity, cash, long_value, positions, buying_power) values ($1,$2,$3,$4,$5,$6)", [ts, r2(eq), sampleCash(), r2(invested), SAMPLE_OPEN.length, sampleCash()]);
      counts.snapshots++;
    };
    for (const b of sessions) {
      const times: [number, number][] = [];
      for (let h = 9; h <= 16; h++) for (const m of [0, 30]) { if ((h === 9 && m === 0) || (h === 16 && m === 30)) continue; times.push([h, m]); }
      const target = closes[b];
      const pts = times.map(([h, m]) => at(b, h, m)).filter((ts) => new Date(ts).getTime() <= now.getTime() - 60_000);
      const n = Math.max(1, pts.length);
      for (let k = 0; k < pts.length; k++) {
        const f = (k + 1) / (b === 0 ? times.length : n);
        const noise = (b === 0 && k === pts.length - 1 ? 0 : (rand() - 0.5) * 110) * Math.sin(Math.PI * Math.min(1, f));
        await snapIns(pts[k], prev + (target - prev) * Math.min(1, f) + noise);
      }
      if (b !== 0) prev = target;
    }
    await snapIns(new Date(now.getTime() - 60_000).toISOString(), endEquity);

    // ---------- llm calls ----------
    const purposes = ["classify_news", "classify_news", "rank_candidates", "write_report", "parse_email", "classify_news", "plan_day", "write_report"];
    for (const b of sessions) {
      for (let k = 0; k < purposes.length; k++) {
        const tin = 1800 + Math.floor(rand() * 5200), tout = 220 + Math.floor(rand() * 900), th = Math.floor(rand() * 400);
        const cost = Math.round(((tin * 0.3 + (tout + th) * 2.5) / 1_000_000) * 1_000_000) / 1_000_000;
        await q.query("insert into anchor.llm_calls (ts, purpose, model, prompt_tokens, output_tokens, thought_tokens, cost_usd, latency_ms, ok) values ($1,$2,$3,$4,$5,$6,$7,$8,true)", [at(b, 6 + k, 10 + k * 3), purposes[k], "sample-model", tin, tout, th, cost, 900 + Math.floor(rand() * 2600)]);
      }
    }

    // ---------- audit ----------
    const auditRows: [string, string, string][] = [
      [at(4, 7, 0), "ingest", "Ingested 112 new news items (sample)"],
      [at(4, 9, 5), "plan", "Plan for the day: 5 candidates chosen (sample)"],
      [at(4, 9, 35), "fill", "Bought 28 AMD at $168.20; must be sold by the third trading day (sample)"],
      [at(4, 11, 20), "close", "Sold 6 LLY at $783.97 (stop_loss); result -$171.78 (-3.50%) (sample)"],
      [at(3, 9, 5), "plan", "Quiet day: nothing cleared the minimum score, no trades (sample)"],
      [at(3, 15, 50), "close", "Sold 28 AMD at $176.61 (take_profit) (sample)"],
      [at(3, 16, 5), "learn", "Updated source trust from 2 closed trades (sample)"],
      [at(2, 18, 10), "email", "Email from the authorised address changed the conditions: version 2 (sample)"],
      [at(1, 7, 20), "email", "Email from an unknown address ignored; nothing changed (sample)"],
      [at(1, 9, 35), "fill", "Bought 24 NVDA at $181.20 (sample)"],
      [at(1, 9, 36), "order", "SMCI buy rejected by the broker: asset not tradable (sample)"],
      [at(0, 9, 35), "fill", "Bought 18 CRM at $239.80 (sample)"],
      [at(0, 9, 50), "close", "Sold 38 XOM at $124.32 (take_profit) (sample)"],
    ];
    for (const [ts, kind, message] of auditRows) await q.query("insert into anchor.audit (ts, kind, message) values ($1,$2,$3)", [ts, kind, message]);
  });

  const stamp = new Date(now.getTime() - 90_000).toISOString();
  await kvSet(db, "last_tick", stamp);
  await kvSet(db, "last_ingest", stamp);
  return counts;
}

async function emailIn(
  ins: (e: { direction: "in" | "out"; kind: string; from: string; to: string; subject: string; body: string; ts: string; status: string; authorized?: boolean | null; intent?: string | null; note?: string | null }) => Promise<number>,
  from: string,
  to: string,
  ts: string,
): Promise<number> {
  return ins({ direction: "in", kind: "change_request", from, to, subject: "Smaller positions, no energy (sample)", body: "SAMPLE DATA. Please keep each new position to about 4% of the portfolio and stay away from energy stocks for now.", ts, status: "applied", authorized: true, intent: "change_conditions", note: "Applied as conditions version 2." });
}
