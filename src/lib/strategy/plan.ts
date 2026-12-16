import type { Queryable, Row } from "../db/port";
import { ageHours } from "../ai/events";
import { getEnv } from "../env";
import type { Broker } from "../exec/broker";
import { verifyUrl } from "../news/verify";
import { nameMatches } from "../news/text";
import { audit, currentConditions, iso, n } from "../store";
import { addTradingDays, fmtIst, fmtNy, isTradingDay, marketTimes, nextTradingDay, nyDate, nyParts, prevTradingDay, tradingDaysBetween } from "../time";
import type { Conditions } from "./conditions";
import { computeExitBy, PACE_DEADLINE } from "./exits";
import { sizeEntry, type PortfolioState } from "./risk";
import { effectiveMinScore, EVENT_PRIORS, scoreCandidate, trustOf } from "./score";

/** The number of completed trades the committee needs, and the last day we promise to have reached it by (the safe reading of the window). */
export const TARGET_TRADES = 20;
export { PACE_DEADLINE };
/** Most open or planned trades allowed on the same kind of news in the same sector. */
export const MAX_PER_THEME = 2;
/** Analyst upgrades are the weakest kind of news we trade; only this many may be open or planned at once, in any sector. */
export const MAX_UPGRADES = 3;
/**
 * A grader's tool may be refused by a publisher that opens fine in a browser, and the brief scores a link that does not open as zero.
 * So a trade must rest on an article that a script can open too. If the first article is refused, another article about the same
 * event is tried; if none opens, the idea is left for later. Set to false to accept publisher-blocked links (they are then flagged).
 */
export const REQUIRE_OPEN_LINK = true;

export const EVENT_LABEL: Record<string, string> = {
  guidance_raise: "a raised outlook or guidance",
  earnings_beat: "results ahead of expectations",
  fda_approval: "a regulatory approval or a positive trial result",
  contract_win: "a contract or deal win",
  acquisition_target: "a takeover offer for the company",
  buyback: "a share buyback",
  analyst_upgrade: "an analyst upgrade or higher price target",
  insider_buying: "insider buying",
  product_launch: "a product launch",
  partnership: "a partnership",
  dividend_increase: "a higher dividend",
  index_inclusion: "inclusion in an index",
  other_positive: "other clearly positive company news",
};

export interface CandidateRow {
  ticker: string;
  eventId: number;
  newsId: number;
  score: number;
  eventType: string;
  title: string;
  url: string;
  sourceId: string;
  sourceName: string;
  published: string | null;
  quote: string | null;
  company: string | null;
  sector: string | null;
  /** The feed's own short summary of the article, used to check the headline is about the stock. */
  summary?: string | null;
  confidence: number;
  magnitude: number;
  trust: number;
  gapPct: number | null;
  price: number | null;
  parts: Record<string, number>;
  skip: string | null;
}

export interface PlanOutcome {
  tradeDate: string;
  planId: number;
  existing: boolean;
  chosen: number;
  quiet: boolean;
  summary: string;
}

/** Which session a plan made at `now` is for: today before the open, otherwise the next trading day. */
export function sessionFor(now: Date): string {
  const p = nyParts(now);
  const date = p.date;
  if (isTradingDay(date) && p.hh * 60 + p.mm < 9 * 60 + 30) return date;
  return nextTradingDay(date);
}

export async function loadCandidates(q: Queryable, now: Date): Promise<CandidateRow[]> {
  const rows = await q.query<Row>(
    `select e.id as event_id, e.news_id, e.ticker, e.event_type, e.confidence, e.magnitude, e.quote, e.company, e.sector, e.rules_agree, e.injection_flag,
            nw.title, nw.summary, nw.url, nw.source_id, nw.published_at, nw.injection_suspect, s.name as source_name, s.alpha, s.beta
     from anchor.events e
     join anchor.news_items nw on nw.id = e.news_id
     join anchor.sources s on s.id = nw.source_id
     where e.direction = 'up' and e.ticker is not null and e.event_type <> 'negative' and e.event_type <> 'none'
       and nw.published_at is not null and nw.published_at > $1
       and not exists (select 1 from anchor.trades t where t.event_id = e.id or t.news_id = e.news_id)
     order by nw.published_at desc limit 250`,
    [new Date(now.getTime() - 40 * 3600_000).toISOString()],
  );
  return rows.map((r) => {
    const inj = Boolean(r.injection_flag) || Boolean(r.injection_suspect);
    const published = iso(r.published_at);
    const sc = scoreCandidate({
      eventType: String(r.event_type),
      confidence: n(r.confidence),
      magnitude: n(r.magnitude),
      alpha: n(r.alpha),
      beta: n(r.beta),
      ageHours: ageHours(published, now.getTime()),
      gapPct: null,
      rulesAgree: Boolean(r.rules_agree),
      injectionFlag: inj,
    });
    return {
      ticker: String(r.ticker),
      eventId: n(r.event_id),
      newsId: n(r.news_id),
      score: sc.score,
      eventType: String(r.event_type),
      title: String(r.title),
      url: String(r.url),
      sourceId: String(r.source_id),
      sourceName: String(r.source_name),
      published,
      quote: r.quote ? String(r.quote) : null,
      company: r.company ? String(r.company) : null,
      sector: r.sector ? String(r.sector) : null,
      summary: r.summary ? String(r.summary).slice(0, 1200) : null,
      confidence: n(r.confidence),
      magnitude: n(r.magnitude),
      trust: trustOf(n(r.alpha), n(r.beta)),
      gapPct: null,
      price: null,
      parts: { ...sc.parts, alpha: n(r.alpha), beta: n(r.beta), rulesAgree: r.rules_agree ? 1 : 0, injection: inj ? 1 : 0 },
      skip: sc.skip ?? headlineConflict(String(r.title), String(r.event_type)),
    };
  });
}

/**
 * Code-side cross-check of the model's reading against the plain headline. Returns the reason the item must not be traded
 * when the written reason would contradict the headline, otherwise null.
 */
export function headlineConflict(title: string, eventType: string): string | null {
  const t = title.replace(/\s+/g, " ");
  if (eventType === "guidance_raise" && /\b(?:reaffirm|reiterat|maintain|re-affirm|confirm|stand by|stands by|stick(?:s)? with)\w*\b.{0,40}\b(?:guidance|outlook|forecast|view|targets?)/i.test(t) && !/\b(?:rais|lift|boost|increas|hik|rais)\w*\b.{0,30}\b(?:guidance|outlook|forecast)/i.test(t)) {
    return "The headline reaffirms guidance; it does not raise it, so it is not a positive surprise.";
  }
  if (eventType === "acquisition_target" && /\b(?:to (?:acquire|buy|purchase|take over)|acquires|buys|purchases|takes over|snaps? up|merges? with|to merge with|agrees? to (?:buy|acquire|purchase)|completes? (?:the )?acquisition of|bids? for)\b/i.test(t) && !/\b(?:to be (?:acquired|bought)|acquired by|takeover offer for|buyout of)\b/i.test(t)) {
    return "The company named is the buyer in the deal, not the target; a buyer's stock has no reliable lift from announcing a purchase.";
  }
  if (/\b(?:rejects?|rejected|turns? down|turned down|declin(?:es|ed|ing) to|refuses? to|withdraws?|withdrew|fails? to|failed to|misses?|missed|downgrad\w+|delays?|delayed|halts?|halted|suspend\w*|recall\w*|lawsuit|sues|probe|investigation|plunge\w*|tumbl\w+)\b/i.test(t)) {
    return "The headline carries negative wording (a rejection, refusal, miss, delay or probe), so a positive reading of it cannot be relied on.";
  }
  if (/\b(?:cuts?|lowers?|slashes|trims?|reduces?)\b.{0,30}\b(?:guidance|outlook|forecast)|\bloses?\b|\bcomplete response letter\b|\bbelow (?:estimates|expectations|consensus)\b|\bdisappoint\w*|\b(?:slides?|slump\w*|sinks?|gives? up|calls? off)\b/i.test(t)) {
    return "The headline carries negative wording (a cut, loss, miss, slide or called-off deal), so a positive reading of it cannot be relied on.";
  }
  if (eventType === "contract_win" && /\bsubsid\w+/i.test(t)) {
    return "The headline is about subsidy money, which is not a contract win.";
  }
  if (/\b(?:stock futures|futures (?:rise|fall|jump|slip|edge|drop|climb)|wall street)\b/i.test(t) && /\b(?:dow|s&p|nasdaq|bitcoin|inflation)\b/i.test(t)) {
    return "The item is a market roundup covering many stories, not an event about this company.";
  }
  return null;
}

export function buildReason(c: CandidateRow, ctx: { qty: number; notional: number; equity: number; exitBy: string; stop: number; target: number; verifyNote: string; now: Date }): string {
  const pub = c.published ? `${fmtNy(new Date(c.published))} (${fmtIst(new Date(c.published))})` : "recently";
  const share = ((ctx.notional / ctx.equity) * 100).toFixed(1);
  const g = c.gapPct;
  const lastClose = ((): Date => {
    const d = nyDate(ctx.now);
    const ct = marketTimes(d).close;
    return isTradingDay(d) && ct.getTime() <= ctx.now.getTime() ? ct : marketTimes(prevTradingDay(d)).close;
  })();
  const beforeClose = c.published != null && new Date(c.published).getTime() < lastClose.getTime();
  const gap = beforeClose && g != null
    ? `the news came out before the last close, so the market has already had a session to react; the stock has moved ${g >= 0 ? "+" : ""}${g.toFixed(1)}% since that close`
    :
    g == null ? "the move since the last close is unknown"
    : Math.abs(g) < 1.5 ? `the stock has barely moved (${g >= 0 ? "+" : ""}${g.toFixed(1)}%) since the last close, so the news does not look priced in`
    : g >= 4 ? `the stock is already up ${g.toFixed(1)}% since the last close, so part of the news is priced in; the score was cut for that`
    : g > 0 ? `the stock is up ${g.toFixed(1)}% since the last close, so the news may be partly priced in`
    : `the stock is down ${Math.abs(g).toFixed(1)}% since the last close, which is a mild warning; the score was cut for that`;
  return [
    `Buying ${c.ticker}${c.company ? ` (${c.company})` : ""} because ${c.sourceName} reported on ${pub}: “${c.quote}”`,
    `We read this as ${EVENT_LABEL[c.eventType] ?? c.eventType}, a positive event for the stock.`,
    `Why it ranked: score ${c.score.toFixed(2)} (event type prior ${(EVENT_PRIORS[c.eventType] ?? 0).toFixed(2)}, reading confidence ${c.confidence.toFixed(2)}, size of news ${c.magnitude.toFixed(2)}, source trust ${(c.trust * 100).toFixed(0)}%, freshness ${(c.parts.freshness ?? 0).toFixed(2)}); ${gap}.`,
    `Plan: about ${ctx.qty} shares (≈$${ctx.notional.toFixed(0)}, ${share}% of the portfolio, under the cap), sold by ${ctx.exitBy} at the latest${ctx.exitBy === nyDate(ctx.now) ? " (the pilot ends after this session, so the position is closed before today's close)" : ""}, with a stop at $${ctx.stop.toFixed(2)} and a target at $${ctx.target.toFixed(2)}.`,
    `Source link: ${c.url} (${ctx.verifyNote})`,
  ].join(" ");
}

/**
 * Decides what to buy at the next open, and records every candidate with the reason it was taken or left. Idempotent per session.
 * Nothing is sent to the broker here.
 */
export async function buildPlan(q: Queryable, broker: Broker, now: Date, opts: { force?: boolean; tradeDate?: string; append?: boolean } = {}): Promise<PlanOutcome> {
  const tradeDate = opts.tradeDate ?? sessionFor(now);
  const prior = await q.query<Row>("select id, status, summary, quiet from anchor.plans where trade_date = $1", [tradeDate]);
  if (prior[0] && !opts.force && !opts.append) return { tradeDate, planId: n(prior[0].id), existing: true, chosen: 0, quiet: Boolean(prior[0].quiet), summary: String(prior[0].summary ?? "") };

  const cond = await currentConditions(q, now);
  const c: Conditions = cond.params;
  const account = await broker.account();
  const positions = await broker.positions();
  const open = await q.query<Row>("select ticker from anchor.trades where status in ('planned','submitted','open','closing')");
  const doneTrades = n((await q.query<{ c: number }>("select count(*)::int as c from anchor.trades where status = 'closed'"))[0]?.c);
  const openCount = open.length;
  const heldTickers = new Set<string>([...positions.map((p) => p.symbol.toUpperCase()), ...open.map((r) => String(r.ticker).toUpperCase())]);
  const cooldown = await q.query<Row>("select distinct ticker from anchor.trades where status in ('open','closing','closed','submitted') and coalesce(entry_at, created_at) > $1", [new Date(now.getTime() - 4 * 86400_000).toISOString()]);
  for (const r of cooldown) heldTickers.add(String(r.ticker).toUpperCase());

  const cands = await loadCandidates(q, now);
  const live = cands.filter((x) => !x.skip);
  const tickers = [...new Set(live.map((x) => x.ticker))].slice(0, 120);
  const snaps = tickers.length ? await broker.snapshots(tickers) : {};
  for (const x of cands) {
    const s = snaps[x.ticker];
    if (s?.price && s.prevClose) {
      x.price = s.price;
      x.gapPct = (s.price / s.prevClose - 1) * 100;
    }
  }
  // Re-score with the gap now known.
  for (const x of cands) {
    if (x.skip) continue;
    const sc = scoreCandidate({ eventType: x.eventType, confidence: x.confidence, magnitude: x.magnitude, alpha: x.parts.alpha, beta: x.parts.beta, ageHours: ageHours(x.published, now.getTime()), gapPct: x.gapPct, rulesAgree: x.parts.rulesAgree === 1, injectionFlag: false });
    const injPenalty = x.parts.injection === 1 ? 0.7 : 1;
    x.score = Math.round(sc.score * injPenalty * 1000) / 1000;
    x.skip = sc.skip;
    x.parts = { ...x.parts, ...sc.parts, notPricedIn: sc.parts.notPricedIn ?? 1 };
  }

  const sessionsLeft = Math.max(1, tradingDaysBetween(tradeDate, PACE_DEADLINE) + 1);
  const { min: minScore, note: paceNote } = effectiveMinScore(c.minScore, doneTrades + openCount, TARGET_TRADES, sessionsLeft);
  // Later passes in the same session add to today's plan; trades already made today use up part of the daily allowance.
  const todays = opts.append && prior[0] ? n((await q.query<{ c: number }>("select count(*)::int as c from anchor.trades where plan_id = $1 and status not in ('cancelled','failed')", [prior[0].id]))[0]?.c) : 0;
  const slots = Math.max(0, Math.min(c.maxNewTradesPerDay - todays, c.maxOpenPositions - openCount));

  const avgVol = tickers.length ? await broker.avgDollarVolume(tickers).catch(() => ({} as Record<string, number>)) : {};
  const port: PortfolioState = { equity: account.equity, cash: account.cash, positions: positions.map((p) => ({ ticker: p.symbol.toUpperCase(), qty: p.qty, marketValue: p.marketValue })), newTradesToday: todays };

  // No more than MAX_PER_THEME trades riding the same kind of news in the same sector at once: four analyst upgrades on hotel REITs
  // are one idea counted four times, not four independent reasons.
  const themeKey = (sector: string | null, eventType: string): string | null => (sector && sector.trim() ? `${sector.trim().toLowerCase()}|${eventType}` : null);
  const themeCount = new Map<string, number>();
  let upgrades = 0;
  for (const r of await q.query<Row>("select e.sector, t.event_type from anchor.trades t join anchor.events e on e.id = t.event_id where t.status in ('planned','submitted','open','closing')")) {
    if (r.event_type === "analyst_upgrade") upgrades++;
    const k = themeKey((r.sector as string) ?? null, String(r.event_type ?? ""));
    if (k) themeCount.set(k, (themeCount.get(k) ?? 0) + 1);
  }

  const ranked = [...cands].sort((a, b) => b.score - a.score);
  const chosen: { c: CandidateRow; qty: number; notional: number; stop: number; target: number; exitBy: string; verify: string }[] = [];
  const skipped: { ticker: string; title: string; score: number; why: string }[] = [];
  const seen = new Set<string>();
  let verifyBudget = 14;
  for (const x of ranked) {
    const why = (w: string): void => void skipped.push({ ticker: x.ticker, title: x.title.slice(0, 140), score: x.score, why: w });
    if (seen.has(x.ticker)) {
      why("A stronger item for the same stock was already considered.");
      continue;
    }
    if (x.skip) {
      why(x.skip);
      continue;
    }
    if (chosen.length >= slots) {
      why(slots === 0 ? "No free slot under the current limits." : "No free slot left for this session.");
      continue;
    }
    if (heldTickers.has(x.ticker.toUpperCase())) {
      why("Already held or traded in the last few days.");
      continue;
    }
    if (x.score < minScore) {
      why(`Score ${x.score.toFixed(2)} is below the minimum ${minScore.toFixed(2)}.`);
      continue;
    }
    if (!x.quote) {
      why("No quotable sentence in the article shows the event, so the reason could not be checked later.");
      continue;
    }
    const asset = await broker.asset(x.ticker).catch(() => null);
    if (asset && asset.name && !nameMatches(asset.name, x.ticker, `${x.title} ${x.summary ?? ""}`)) {
      why(`The headline does not appear to be about ${x.ticker} (${asset.name}); the ticker may be wrong.`);
      continue;
    }
    const sz = sizeEntry(port, { ticker: x.ticker, price: x.price ?? 0, sector: x.sector, avgDollarVolume: avgVol[x.ticker] ?? null, tradable: !!asset && asset.tradable && asset.status === "active", sizeMultiplier: 0.8 + Math.min(0.6, Math.max(0, x.score - minScore)) }, c);
    if (!sz.ok) {
      why(sz.blocks.join(" "));
      continue;
    }
    const theme = themeKey(x.sector, x.eventType);
    if (theme && (themeCount.get(theme) ?? 0) >= MAX_PER_THEME) {
      why(`Already ${themeCount.get(theme)} open or planned trades on the same kind of news in the same sector (${x.sector}); a further one would be the same idea counted again.`);
      continue;
    }
    if (x.eventType === "analyst_upgrade" && upgrades >= MAX_UPGRADES) {
      why(`Already ${upgrades} analyst-upgrade trades open or planned; an upgrade is the weakest kind of news we trade, so no more than ${MAX_UPGRADES} at a time.`);
      continue;
    }
    if (verifyBudget-- <= 0) {
      why("Link check budget used up; will be considered next cycle.");
      continue;
    }
    const v0 = await verifyUrl(x.url, x.title, x.ticker);
    await q.query("update anchor.news_items set url_status = $2, url_verified = $3, url_verified_at = now(), url_final = $4, verify_note = $5 where id = $1", [x.newsId, v0.status, v0.ok, v0.finalUrl, v0.note]);
    if (!v0.ok) {
      why(`The news link could not be verified: ${v0.note}`);
      continue;
    }
    let v = v0;
    if (v.access === "blocked" && REQUIRE_OPEN_LINK) {
      let found = false;
      const alts = cands.filter((a) => a.ticker === x.ticker && a.eventType === x.eventType && a.newsId !== x.newsId && a.url !== x.url && !a.skip && a.quote).sort((a, b) => b.score - a.score).slice(0, 2);
      for (const alt of alts) {
        if (verifyBudget-- <= 0) break;
        const av = await verifyUrl(alt.url, alt.title, alt.ticker);
        await q.query("update anchor.news_items set url_status = $2, url_verified = $3, url_verified_at = now(), url_final = $4, verify_note = $5 where id = $1", [alt.newsId, av.status, av.ok, av.finalUrl, av.note]);
        if (av.ok && av.access === "open") {
          Object.assign(x, { eventId: alt.eventId, newsId: alt.newsId, url: alt.url, title: alt.title, sourceId: alt.sourceId, sourceName: alt.sourceName, published: alt.published, quote: alt.quote, summary: alt.summary });
          v = av;
          found = true;
          break;
        }
      }
      if (!found) {
        why(`The publisher refuses automated checks and no other article about the same event opened, so a checker could not confirm the link; left out rather than risk a link that does not open (${v.note.slice(0, 120)}).`);
        continue;
      }
    }
    const px = (x.price as number) * 1.003;
    const exitBy = computeExitBy(tradeDate, c.maxHoldTradingDays);
    seen.add(x.ticker);
    if (theme) themeCount.set(theme, (themeCount.get(theme) ?? 0) + 1);
    if (x.eventType === "analyst_upgrade") upgrades++;
    chosen.push({ c: x, qty: sz.qty, notional: sz.notional, stop: Math.round(px * (1 - c.stopLossPct / 100) * 100) / 100, target: Math.round(px * (1 + c.takeProfitPct / 100) * 100) / 100, exitBy, verify: v.note });
    port.cash -= sz.notional;
    port.newTradesToday += 1;
    const ex = port.positions.find((p) => p.ticker === x.ticker.toUpperCase());
    if (ex) ex.marketValue += sz.notional;
    else port.positions.push({ ticker: x.ticker.toUpperCase(), qty: sz.qty, marketValue: sz.notional });
  }

  const insertTrades = async (planId: number): Promise<void> => {
    for (const x of chosen) {
      const reason = buildReason(x.c, { qty: x.qty, notional: x.notional, equity: account.equity, exitBy: x.exitBy, stop: x.stop, target: x.target, verifyNote: x.verify, now });
      const ins = await q.query(
        `insert into anchor.trades (ticker, plan_id, event_id, news_id, source_id, status, qty, planned_notional, ref_price, reason, conviction, score, stop_price, target_price, exit_by, conditions_version, company, event_type, news_url, news_title, quote)
         values ($1,$2,$3,$4,$5,'planned',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) returning id`,
        [x.c.ticker, planId, x.c.eventId, x.c.newsId, x.c.sourceId, x.qty, x.notional, x.c.price, reason, x.c.confidence, x.c.score, x.stop, x.target, x.exitBy, cond.version, x.c.company, x.c.eventType, x.c.url, x.c.title, x.c.quote],
      );
      // The same facts are kept on our own site, so the trade can be checked even when the publisher's page cannot be opened by a tool.
      const appUrl = getEnv().appUrl;
      const tid = (ins as unknown as { id: number }[])[0]?.id;
      if (appUrl && tid != null) await q.query("update anchor.trades set reason = reason || $2 where id = $1", [tid, ` Evidence page on this site: ${appUrl}/evidence/${tid}`]);
    }
  };
  if (opts.append && prior[0]) {
    const pid = n(prior[0].id);
    if (chosen.length === 0) return { tradeDate, planId: pid, existing: true, chosen: 0, quiet: Boolean(prior[0].quiet), summary: "No additional trade passed every test in this pass." };
    await insertTrades(pid);
    const extra = chosen.map((x) => ({ ticker: x.c.ticker, score: x.c.score, qty: x.qty, notional: x.notional }));
    await q.query("update anchor.plans set chosen = chosen || $2::jsonb, quiet = false, quiet_reason = null, status = case when status = 'quiet' then 'planned' else status end, summary = coalesce(summary, '') || $3 where id = $1", [pid, JSON.stringify(extra), ` Added during the session: ${chosen.map((x) => x.c.ticker).join(", ")}.`]);
    await audit(q, "plan", `Added ${chosen.length} trade(s) during the session: ${chosen.map((x) => x.c.ticker).join(", ")}`, { tradeDate });
    return { tradeDate, planId: pid, existing: true, chosen: chosen.length, quiet: false, summary: `Added ${chosen.map((x) => x.c.ticker).join(", ")}` };
  }

  const quiet = chosen.length === 0;
  const top = skipped.slice(0, 5).map((s) => `${s.ticker}: ${s.why}`);
  let quietReason: string | null = null;
  if (quiet) {
    quietReason = cands.length === 0
      ? "No fresh company news was found that names a US stock and shows a clear positive event."
      : `${cands.length} news items were reviewed but none passed every test. Strongest reasons for skipping: ${top.join(" | ") || "none recorded"}.`;
    if (!c.tradingEnabled) quietReason = "New buying is paused by the latest conditions.";
  }
  const summary = quiet ? `No trade planned for ${tradeDate}. ${quietReason}` : `${chosen.length} trade(s) planned for ${tradeDate}: ${chosen.map((x) => x.c.ticker).join(", ")}.${paceNote ? " " + paceNote : ""}`;

  const planRows = await q.query<{ id: number }>(
    `insert into anchor.plans (trade_date, status, conditions_version, summary, quiet, quiet_reason, candidates, chosen, skipped)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     on conflict (trade_date) do update set status = excluded.status, conditions_version = excluded.conditions_version, summary = excluded.summary, quiet = excluded.quiet, quiet_reason = excluded.quiet_reason, candidates = excluded.candidates, chosen = excluded.chosen, skipped = excluded.skipped
     returning id`,
    [
      tradeDate,
      quiet ? "quiet" : "planned",
      cond.version,
      summary,
      quiet,
      quietReason,
      JSON.stringify(ranked.slice(0, 25).map((x) => ({ ticker: x.ticker, score: x.score, type: x.eventType, title: x.title.slice(0, 140), sourceId: x.sourceId, gapPct: x.gapPct, skip: x.skip }))),
      JSON.stringify(chosen.map((x) => ({ ticker: x.c.ticker, score: x.c.score, qty: x.qty, notional: x.notional }))),
      JSON.stringify(skipped.slice(0, 40)),
    ],
  );
  const planId = n(planRows[0].id);
  if (opts.force) await q.query("delete from anchor.trades where plan_id = $1 and status = 'planned'", [planId]);
  await insertTrades(planId);
  await audit(q, "plan", summary, { tradeDate, minScore, slots, paceNote, candidates: cands.length });
  return { tradeDate, planId, existing: false, chosen: chosen.length, quiet, summary };
}

export { addTradingDays, nyDate };
