import type { Queryable, Row } from "../db/port";
import { getEnv } from "../env";
import { audit, currentConditions, iso, n, nn } from "../store";
import { exitVerdict, computeExitBy } from "../strategy/exits";
import { sizeEntry, trimsNeeded, type PortfolioState } from "../strategy/risk";
import { trustOf, updateTrust } from "../strategy/score";
import { nyDate, nyParts } from "../time";
import type { Broker, BrokerOrder } from "./broker";

/**
 * Order handling. Alpaca is the source of truth: after every action we read its orders and positions back and
 * update our own records from them. Every entry re-checks the risk rules against live numbers at the moment of the order.
 */

export interface TradeRow {
  id: number;
  ticker: string;
  status: string;
  qty: number;
  refPrice: number | null;
  entryOrderId: string | null;
  entryAt: string | null;
  entryPrice: number | null;
  stopPrice: number | null;
  targetPrice: number | null;
  protectiveOrderId: string | null;
  exitBy: string | null;
  exitOrderId: string | null;
  exitReason: string | null;
  sourceId: string | null;
  planId: number | null;
  conditionsVersion: number | null;
  score: number | null;
}

const map = (r: Row): TradeRow => ({
  id: n(r.id), ticker: String(r.ticker), status: String(r.status), qty: n(r.qty), refPrice: nn(r.ref_price), entryOrderId: (r.entry_order_id as string) ?? null,
  entryAt: iso(r.entry_at), entryPrice: nn(r.entry_price), stopPrice: nn(r.stop_price), targetPrice: nn(r.target_price), protectiveOrderId: (r.protective_order_id as string) ?? null,
  exitBy: r.exit_by ? (r.exit_by instanceof Date ? r.exit_by.toISOString().slice(0, 10) : String(r.exit_by).slice(0, 10)) : null, exitOrderId: (r.exit_order_id as string) ?? null, exitReason: (r.exit_reason as string) ?? null,
  sourceId: (r.source_id as string) ?? null, planId: nn(r.plan_id), conditionsVersion: nn(r.conditions_version), score: nn(r.score),
});

export async function tradesByStatus(q: Queryable, statuses: string[]): Promise<TradeRow[]> {
  const r = await q.query<Row>("select * from anchor.trades where status = any($1::text[]) order by id", [statuses]);
  return r.map(map);
}

async function recordOrder(q: Queryable, tradeId: number | null, o: BrokerOrder): Promise<void> {
  await q.query(
    `insert into anchor.orders (alpaca_id, client_order_id, trade_id, symbol, side, qty, type, tif, status, filled_qty, filled_avg_price, submitted_at, filled_at, raw, updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now())
     on conflict (alpaca_id) do update set status = excluded.status, filled_qty = excluded.filled_qty, filled_avg_price = excluded.filled_avg_price, filled_at = excluded.filled_at, raw = excluded.raw, updated_at = now()`,
    [o.id, o.clientOrderId, tradeId, o.symbol, o.side, o.qty, o.type, o.tif, o.status, o.filledQty, o.filledAvgPrice, o.submittedAt, o.filledAt, JSON.stringify(o.raw ?? null)],
  );
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface ExecReport {
  placed: number;
  skipped: { ticker: string; why: string }[];
}

/** Sends the planned buys for today at the open, after re-checking price drift and every risk rule with live numbers. */
export async function executePlan(q: Queryable, broker: Broker, now: Date): Promise<ExecReport> {
  const env = getEnv();
  const rep: ExecReport = { placed: 0, skipped: [] };
  if (env.tradingMode === "dry-run") {
    await audit(q, "execute", "TRADING_MODE is dry-run: planned trades were not sent to the broker.");
    return rep;
  }
  const today = nyDate(now);
  // A trade planned for an earlier day that never reached the open is closed out, so it cannot hold a slot or block a ticker.
  await q.query("update anchor.trades t set status = 'cancelled', note = 'The day of its plan passed without the order being sent; nothing was bought.', updated_at = now() from anchor.plans p where p.id = t.plan_id and t.status = 'planned' and p.trade_date < $1", [today]);
  const planned = await q.query<Row>("select t.* from anchor.trades t join anchor.plans p on p.id = t.plan_id where t.status = 'planned' and p.trade_date = $1 order by t.score desc nulls last, t.id", [today]);
  if (planned.length === 0) return rep;
  const cond = await currentConditions(q, now);
  const c = cond.params;
  const acct = await broker.account();
  if (acct.tradingBlocked) {
    await audit(q, "execute", "Account reports trading is blocked; nothing sent.");
    return rep;
  }
  const positions = await broker.positions();
  const port: PortfolioState = { equity: acct.equity, cash: acct.cash, positions: positions.map((p) => ({ ticker: p.symbol.toUpperCase(), qty: p.qty, marketValue: p.marketValue })), newTradesToday: 0 };
  const already = await q.query<{ c: number }>("select count(*)::int as c from anchor.trades where status in ('submitted','open','closing','closed') and entry_at >= $1", [new Date(now.getTime() - 20 * 3600_000).toISOString()]);
  port.newTradesToday = n(already[0]?.c);

  // The sector the plan was made on, so a change of conditions that arrives between the plan and the open (for example "avoid technology") still applies.
  const sectorOf = new Map<number, string | null>();
  for (const r of await q.query<Row>("select t.id, e.sector from anchor.trades t left join anchor.events e on e.id = t.event_id where t.id = any($1::bigint[])", [planned.map((x) => n(x.id))])) sectorOf.set(n(r.id), (r.sector as string) ?? null);

  const symbols = planned.map((r) => String(r.ticker));
  const snaps = await broker.snapshots(symbols);
  const vols = await broker.avgDollarVolume(symbols).catch(() => ({} as Record<string, number>));
  for (const r of planned) {
    const t = map(r);
    const fail = async (why: string, status = "cancelled"): Promise<void> => {
      await q.query("update anchor.trades set status = $2, note = $3, updated_at = now() where id = $1", [t.id, status, why.slice(0, 500)]);
      rep.skipped.push({ ticker: t.ticker, why });
      await audit(q, "execute", `${t.ticker} not bought: ${why}`);
    };
    if (env.killSwitch) {
      await fail("The trading kill switch is on.");
      continue;
    }
    if (!c.tradingEnabled) {
      await fail("New buying was paused by the conditions before the open.");
      continue;
    }
    // A data hiccup in the first minutes after the open must not cancel a good trade for the day: wait and try again next minute.
    const earlyMinutes = nyParts(now).hh * 60 + nyParts(now).mm;
    const early = earlyMinutes < 9 * 60 + 55;
    const retry = (why: string): void => {
      rep.skipped.push({ ticker: t.ticker, why: `${why} Will try again next minute.` });
    };
    // Rules that changed after the plan was made: the idea has to pass them too.
    const planMin = t.conditionsVersion != null && cond.version !== t.conditionsVersion ? nn((await q.query<Row>("select params->>'minScore' as m from anchor.conditions where version = $1", [t.conditionsVersion]))[0]?.m) : null;
    if (planMin != null && c.minScore > planMin && t.score != null && t.score < c.minScore) {
      await fail(`The conditions changed after the plan was made (now version ${cond.version}); this idea scored ${t.score.toFixed(2)}, below the new minimum of ${c.minScore.toFixed(2)}.`);
      continue;
    }
    const s = snaps[t.ticker];
    if (!s?.price) {
      if (early) { retry("No live price yet."); continue; }
      await fail("No live price at the open.");
      continue;
    }
    const ref = t.refPrice ?? s.price;
    if (s.price > ref * 1.04) {
      await fail(`Price jumped to $${s.price.toFixed(2)} (planned near $${ref.toFixed(2)}); the news is likely priced in, so no chase.`);
      continue;
    }
    if (s.price < ref * 0.95) {
      await fail(`Price fell to $${s.price.toFixed(2)} (planned near $${ref.toFixed(2)}); the market disagrees with the news.`);
      continue;
    }
    const row = r as Row;
    const assetInfo = await broker.asset(t.ticker).then((a) => ({ a, failed: false }), () => ({ a: null, failed: true }));
    if (assetInfo.failed && early) { retry("The asset lookup failed."); continue; }
    if (vols[t.ticker] == null && early) { retry("The recent trading volume could not be read yet."); continue; }
    const asset = assetInfo.a;
    const sz = sizeEntry(port, { ticker: t.ticker, price: s.price, sector: sectorOf.get(t.id) ?? null, avgDollarVolume: vols[t.ticker] ?? 0, tradable: !!asset?.tradable, sizeMultiplier: 1 }, c);
    if (!sz.ok) {
      await fail(sz.blocks.join(" "));
      continue;
    }
    const qty = Math.min(sz.qty, t.qty > 0 ? Math.max(t.qty, 1) : sz.qty);
    const cid = `al-${t.id}-buy`;
    try {
      // If an earlier pass already sent this order (a crash between sending and saving), adopt it instead of sending again.
      const existing = await broker.getOrderByClientId(cid).catch(() => null);
      if (existing) {
        await recordOrder(q, t.id, existing);
        await q.query("update anchor.trades set status = 'submitted', entry_order_id = $2, qty = $3, updated_at = now() where id = $1", [t.id, existing.id, existing.qty || qty]);
        await audit(q, "order", `Adopted the buy order already sent for ${t.ticker} (order ${existing.id}).`, { tradeId: t.id });
        rep.placed++;
        continue;
      }
      const o = await broker.submitOrder({ symbol: t.ticker, side: "buy", qty, type: "market", timeInForce: "day", clientOrderId: cid });
      await recordOrder(q, t.id, o);
      await q.query("update anchor.trades set status = 'submitted', entry_order_id = $2, qty = $3, updated_at = now() where id = $1", [t.id, o.id, qty]);
      port.cash -= qty * s.price * 1.003;
      port.newTradesToday += 1;
      const ex = port.positions.find((p) => p.ticker === t.ticker);
      if (ex) ex.marketValue += qty * s.price;
      else port.positions.push({ ticker: t.ticker, qty, marketValue: qty * s.price });
      rep.placed++;
      await audit(q, "order", `Buy ${qty} ${t.ticker} submitted (order ${o.id})`, { tradeId: t.id });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // A duplicate-id refusal means the order exists: adopt it. Any other refusal is final for this trade.
      const dup = /client_order_id|already exists|must be unique/i.test(msg) ? await broker.getOrderByClientId(cid).catch(() => null) : null;
      if (dup) {
        await recordOrder(q, t.id, dup);
        await q.query("update anchor.trades set status = 'submitted', entry_order_id = $2, qty = $3, updated_at = now() where id = $1", [t.id, dup.id, dup.qty || qty]);
        await audit(q, "order", `Adopted the buy order already sent for ${t.ticker} (order ${dup.id}).`, { tradeId: t.id });
        rep.placed++;
      } else {
        await fail(`The broker refused the order: ${msg.slice(0, 200)}`, "failed");
      }
    }
  }
  await q.query("update anchor.plans set status = 'done' where trade_date = $1 and status = 'planned'", [today]);
  return rep;
}

/**
 * The reason is written at 07:30 from the plan. Once the order fills, the sentence with the planned size, stop and target is replaced by
 * what really happened, so the text reads as one account that matches the broker's records.
 */
async function noteFill(q: Queryable, tradeId: number, qty: number, price: number, stop: number, target: number, exitBy: string | null): Promise<void> {
  const r = (await q.query<Row>("select reason, ref_price from anchor.trades where id = $1", [tradeId]))[0];
  const text = String(r?.reason ?? "");
  if (text.includes("Order filled:")) return;
  const ref = nn(r?.ref_price);
  const planned = /about (\d+) shares/.exec(text)?.[1];
  const jump = ref && price > ref * 1.01 ? ` The fill came in ${((price / ref - 1) * 100).toFixed(1)}% above the price the plan was made at, so the \u201Cbarely moved\u201D remark above describes the pre-market price.` : "";
  const done = `Order filled: bought ${qty} shares at $${price.toFixed(2)} (about $${Math.round(qty * price).toLocaleString("en-US")})${planned && Number(planned) !== qty ? `, fewer than the ${planned} first planned because the size was re-checked against live prices and cash at the open` : ""}; to be sold by ${exitBy ?? "the last allowed day"} at the latest, with a stop at $${stop.toFixed(2)} and a target at $${target.toFixed(2)}, both measured from the fill price.${jump}`;
  const replaced = /Plan: about \d+ shares.*?target at \$[\d.,]+\./.exec(text) ? text.replace(/Plan: about \d+ shares.*?target at \$[\d.,]+\./, done) : `${text} ${done}`;
  await q.query("update anchor.trades set reason = $2 where id = $1", [tradeId, replaced]);
}

/** Reads Alpaca's orders back and brings our trade records in line: fills, closes, stop-outs, rejections. */
export async function reconcile(q: Queryable, broker: Broker, now: Date): Promise<{ opened: number; closed: number; failed: number }> {
  const rep = { opened: 0, closed: 0, failed: 0 };
  const cond = await currentConditions(q, now);

  for (const t of await tradesByStatus(q, ["submitted"])) {
    if (!t.entryOrderId) continue;
    const o = await broker.getOrder(t.entryOrderId);
    if (!o) continue;
    await recordOrder(q, t.id, o);
    if (o.status === "filled" || (o.status === "partially_filled" && o.filledQty > 0 && ["canceled", "expired"].includes(o.status))) {
      const entryAt = o.filledAt ? new Date(o.filledAt) : now;
      const price = o.filledAvgPrice ?? t.refPrice ?? 0;
      const qty = o.filledQty || t.qty;
      const condAtEntry = await currentConditions(q, entryAt);
      const exitBy = computeExitBy(nyDate(entryAt), condAtEntry.params.maxHoldTradingDays);
      const stop = Math.round(price * (1 - cond.params.stopLossPct / 100) * 100) / 100;
      const target = Math.round(price * (1 + cond.params.takeProfitPct / 100) * 100) / 100;
      await q.query("update anchor.trades set status = 'open', entry_at = $2, entry_price = $3, qty = $4, exit_by = $5, stop_price = $6, target_price = $7, updated_at = now() where id = $1", [t.id, entryAt.toISOString(), price, qty, exitBy, stop, target]);
      rep.opened++;
      await noteFill(q, t.id, qty, price, stop, target, exitBy);
      await audit(q, "fill", `Bought ${qty} ${t.ticker} at $${price.toFixed(2)}; must be sold by ${exitBy}`, { tradeId: t.id });
      // A resting stop at the broker protects the position even if this system were unreachable.
      try {
        const so = await broker.submitOrder({ symbol: t.ticker, side: "sell", qty, type: "stop", timeInForce: "gtc", stopPrice: stop, clientOrderId: `al-${t.id}-stop` });
        await recordOrder(q, t.id, so);
        await q.query("update anchor.trades set protective_order_id = $2 where id = $1", [t.id, so.id]);
      } catch (e) {
        await audit(q, "order", `Could not place the protective stop for ${t.ticker}: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}. The monitor still enforces the stop.`);
      }
    } else if (["canceled", "expired", "rejected", "done_for_day"].includes(o.status)) {
      if (o.filledQty > 0) {
        // Partly filled, then the rest cancelled: keep what we hold.
        const entryAt = o.filledAt ? new Date(o.filledAt) : now;
        const price = o.filledAvgPrice ?? t.refPrice ?? 0;
        const exitBy = computeExitBy(nyDate(entryAt), cond.params.maxHoldTradingDays);
        await q.query("update anchor.trades set status = 'open', entry_at = $2, entry_price = $3, qty = $4, exit_by = $5, stop_price = $6, target_price = $7, updated_at = now() where id = $1", [t.id, entryAt.toISOString(), price, o.filledQty, exitBy, price * (1 - cond.params.stopLossPct / 100), price * (1 + cond.params.takeProfitPct / 100)]);
        rep.opened++;
        await noteFill(q, t.id, o.filledQty, price, Math.round(price * (1 - cond.params.stopLossPct / 100) * 100) / 100, Math.round(price * (1 + cond.params.takeProfitPct / 100) * 100) / 100, exitBy);
      } else {
        await q.query("update anchor.trades set status = 'failed', note = $2, updated_at = now() where id = $1", [t.id, `Entry order ${o.status}; nothing was bought.`]);
        rep.failed++;
      }
    }
  }

  // Protective stops that fired.
  for (const t of await tradesByStatus(q, ["open"])) {
    if (!t.protectiveOrderId) continue;
    const so = await broker.getOrder(t.protectiveOrderId);
    if (so && so.status === "filled" && so.filledAvgPrice != null) {
      await closeRecord(q, t, so, "stop_loss", "The broker's resting stop order was triggered.");
      rep.closed++;
    }
  }
  // Exit orders we sent.
  for (const t of await tradesByStatus(q, ["closing"])) {
    if (!t.exitOrderId) continue;
    const o = await broker.getOrder(t.exitOrderId);
    if (!o) continue;
    await recordOrder(q, t.id, o);
    if (o.status === "filled" && o.filledAvgPrice != null) {
      await closeRecord(q, t, o, t.exitReason ?? "time_limit", "");
      rep.closed++;
    } else if (["canceled", "expired", "rejected"].includes(o.status)) {
      await q.query("update anchor.trades set status = 'open', exit_order_id = null, updated_at = now() where id = $1", [t.id]);
      await audit(q, "order", `Exit order for ${t.ticker} ended as ${o.status}; the position is open again and will be retried.`);
    }
  }
  return rep;
}

async function closeRecord(q: Queryable, t: TradeRow, o: BrokerOrder, reason: string, detail: string): Promise<void> {
  const exitPrice = o.filledAvgPrice as number;
  const entry = t.entryPrice ?? exitPrice;
  const pnl = (exitPrice - entry) * t.qty;
  const ret = entry > 0 ? (exitPrice / entry - 1) * 100 : 0;
  await q.query("update anchor.trades set status = 'closed', exit_order_id = $2, exit_at = $3, exit_price = $4, exit_reason = $5, pnl = $6, return_pct = $7, updated_at = now() where id = $1", [t.id, o.id, o.filledAt ?? new Date().toISOString(), exitPrice, reason, pnl, ret]);
  if (t.protectiveOrderId && o.id !== t.protectiveOrderId) {
    // already cancelled before the sell; nothing else to do
  }
  await audit(q, "close", `Sold ${t.qty} ${t.ticker} at $${exitPrice.toFixed(2)} (${reason}); result ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)} (${ret.toFixed(2)}%). ${detail}`, { tradeId: t.id });
}

/** Cancels a trade's resting stop and waits until it is really gone. Returns "gone", "filled" (it triggered meanwhile) or "still_live". */
async function cancelStop(q: Queryable, broker: Broker, t: TradeRow): Promise<"gone" | "filled" | "still_live"> {
  if (!t.protectiveOrderId) return "gone";
  try {
    await broker.cancelOrder(t.protectiveOrderId);
  } catch {
    // fall through: we check its real state below
  }
  for (let i = 0; i < 6; i++) {
    const so = await broker.getOrder(t.protectiveOrderId).catch(() => null);
    if (!so || ["canceled", "expired"].includes(so.status)) {
      // The stop no longer exists: forget it, so that if the sell that follows is refused, a fresh stop is placed on the next minute.
      await q.query("update anchor.trades set protective_order_id = null where id = $1", [t.id]);
      return "gone";
    }
    if (so.status === "filled" && so.filledAvgPrice != null) {
      await closeRecord(q, t, so, "stop_loss", "The resting stop filled while we were exiting.");
      return "filled";
    }
    await sleep(400);
  }
  return "still_live";
}

/** Puts a fresh resting stop under the shares still held (after a trim). */
async function placeStop(q: Queryable, broker: Broker, t: TradeRow, qty: number): Promise<void> {
  if (!(qty > 0) || t.stopPrice == null) return;
  try {
    const so = await broker.submitOrder({ symbol: t.ticker, side: "sell", qty, type: "stop", timeInForce: "gtc", stopPrice: t.stopPrice, clientOrderId: `al-${t.id}-stop-${Date.now()}` });
    await recordOrder(q, t.id, so);
    await q.query("update anchor.trades set protective_order_id = $2 where id = $1", [t.id, so.id]);
  } catch (e) {
    await audit(q, "order", `Could not re-place the stop for ${t.ticker}: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}. The monitor still enforces it.`);
  }
}

/** Sells a position now: cancels its resting stop first (shares held for an order cannot be sold), then sends a market sell. */
export async function closeTrade(q: Queryable, broker: Broker, t: TradeRow, reason: string, detail: string): Promise<boolean> {
  if (t.protectiveOrderId) {
    const gone = await cancelStop(q, broker, t);
    if (gone === "filled") return true;
    if (gone === "still_live") {
      await audit(q, "order", `The resting stop for ${t.ticker} could not be cancelled yet, so the sell is held back and will be retried next minute.`);
      return false;
    }
  }
  const positions = await broker.positions();
  const held = positions.find((p) => p.symbol.toUpperCase() === t.ticker.toUpperCase());
  if (!held || held.qty <= 0) {
    await audit(q, "close", `${t.ticker} is no longer held at the broker; marking the trade closed at the last known price.`);
    const snap = (await broker.snapshots([t.ticker]))[t.ticker];
    await closeRecord(q, t, { id: t.exitOrderId ?? "none", clientOrderId: "", symbol: t.ticker, side: "sell", qty: t.qty, filledQty: t.qty, filledAvgPrice: snap?.price ?? t.entryPrice, type: "", tif: "", status: "filled", submittedAt: null, filledAt: new Date().toISOString() }, reason, "Position was already gone at the broker.");
    return true;
  }
  const qty = Math.min(t.qty, held.qty);
  try {
    // Never send a second sell for shares that already have a sell order working: that could turn into a short sale.
    const working = (await broker.listOrders({ status: "open" })).filter((o) => o.symbol.toUpperCase() === t.ticker.toUpperCase() && o.side === "sell" && o.id !== t.protectiveOrderId);
    if (working.length > 0) {
      await q.query("update anchor.trades set status = 'closing', exit_order_id = coalesce(exit_order_id, $2), exit_reason = coalesce(exit_reason, $3), updated_at = now() where id = $1", [t.id, working[0].id, reason]);
      await audit(q, "order", `A sell for ${t.ticker} is already working (order ${working[0].id}); not sending another.`);
      return true;
    }
    const o = await broker.submitOrder({ symbol: t.ticker, side: "sell", qty, type: "market", timeInForce: "day", clientOrderId: `al-${t.id}-sell-${Date.now()}` });
    await recordOrder(q, t.id, o);
    await q.query("update anchor.trades set status = 'closing', exit_order_id = $2, exit_reason = $3, updated_at = now() where id = $1", [t.id, o.id, reason]);
    await audit(q, "order", `Sell ${qty} ${t.ticker} submitted: ${reason}. ${detail}`, { tradeId: t.id });
    return true;
  } catch (e) {
    await audit(q, "order", `Sell of ${t.ticker} failed: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}. Will retry.`);
    return false;
  }
}

/** One look at every open position: sells anything that hit its stop, its target, or its time limit. Run every minute while the market is open. */
export async function monitor(q: Queryable, broker: Broker, now: Date): Promise<{ checked: number; exits: number; trims: number }> {
  const env = getEnv();
  const open = await tradesByStatus(q, ["open"]);
  const rep = { checked: open.length, exits: 0, trims: 0 };
  if (open.length === 0) return rep;
  const cond = await currentConditions(q, now);
  // A data outage must not stop the time-limit sells, which need no price.
  const snaps = await broker.snapshots(open.map((t) => t.ticker)).catch(async (e) => {
    await audit(q, "order", `Prices could not be read this minute (${e instanceof Error ? e.message.slice(0, 120) : String(e)}); time-limit exits still run.`);
    return {} as Awaited<ReturnType<Broker["snapshots"]>>;
  });
  for (const t of open) {
    const entryDate = t.entryAt ? nyDate(new Date(t.entryAt)) : nyDate(now);
    const v = exitVerdict({ ticker: t.ticker, entryDate, exitBy: t.exitBy ?? computeExitBy(entryDate, cond.params.maxHoldTradingDays), entryPrice: t.entryPrice ?? 0, stopPrice: t.stopPrice, targetPrice: t.targetPrice }, snaps[t.ticker]?.price ?? null, now, cond.params.maxHoldTradingDays, env.pilotEnd);
    if (v.exit) {
      if (await closeTrade(q, broker, t, v.reason, v.detail)) rep.exits++;
    }
  }
  // Positions over the cap (the cap may have just been lowered by email, or the price drifted): trim them back.
  // The resting stop reserves the shares, so it is cancelled first, the surplus sold, and a new stop placed for the rest.
  const acct = await broker.account();
  const pos = await broker.positions();
  for (const tr of trimsNeeded(pos.map((p) => ({ ticker: p.symbol.toUpperCase(), qty: p.qty, marketValue: p.marketValue })), acct.equity, cond.params)) {
    const tradeRow = (await tradesByStatus(q, ["open"])).find((x) => x.ticker.toUpperCase() === tr.ticker);
    try {
      if (tradeRow?.protectiveOrderId) {
        const g = await cancelStop(q, broker, tradeRow);
        if (g === "still_live") {
          await audit(q, "order", `Trim of ${tr.ticker} waits: its stop could not be cancelled yet.`);
          continue;
        }
        if (g === "filled") continue;
      }
      await broker.submitOrder({ symbol: tr.ticker, side: "sell", qty: tr.sellQty, type: "market", timeInForce: "day", clientOrderId: `al-trim-${tr.ticker}-${Date.now()}` });
      await audit(q, "order", `${tr.ticker} was ${tr.shareNow.toFixed(1)}% of the portfolio, over the ${cond.params.maxPositionPct}% cap; sold ${tr.sellQty} shares to respect it.`);
      rep.trims++;
      if (tradeRow) {
        const left = Math.max(0, tradeRow.qty - tr.sellQty);
        await q.query("update anchor.trades set qty = $2, protective_order_id = null, updated_at = now() where id = $1", [tradeRow.id, left]);
        await placeStop(q, broker, { ...tradeRow, qty: left, protectiveOrderId: null }, left);
      }
    } catch (e) {
      await audit(q, "order", `Trim of ${tr.ticker} failed: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`);
      if (tradeRow && !tradeRow.protectiveOrderId) await placeStop(q, broker, tradeRow, tradeRow.qty);
    }
  }
  // A position that has no resting stop at the broker (the first attempt failed, or a partial fill never got one) gets one now, and again every minute until it has one.
  try {
    const openRows = await tradesByStatus(q, ["open"]);
    const workingNow = openRows.some((t) => t.protectiveOrderId) ? await broker.listOrders({ status: "open" }) : [];
    // A recorded stop that the broker has cancelled (a cancel that was still pending when an exit was attempted) is forgotten, so a fresh one is placed.
    for (const t of openRows) {
      if (!t.protectiveOrderId || workingNow.some((o) => o.id === t.protectiveOrderId)) continue;
      const so = await broker.getOrder(t.protectiveOrderId).catch(() => null);
      if (so && ["canceled", "expired", "rejected"].includes(so.status)) {
        await q.query("update anchor.trades set protective_order_id = null where id = $1", [t.id]);
        t.protectiveOrderId = null;
      }
    }
    const bare = openRows.filter((t) => !t.protectiveOrderId && t.qty > 0 && t.stopPrice != null);
    if (bare.length) {
      const working = await broker.listOrders({ status: "open" });
      for (const t of bare) {
        const have = working.find((o) => o.symbol.toUpperCase() === t.ticker.toUpperCase() && o.side === "sell" && o.type === "stop");
        if (have) {
          await q.query("update anchor.trades set protective_order_id = $2 where id = $1", [t.id, have.id]);
          continue;
        }
        await placeStop(q, broker, t, t.qty);
      }
    }
  } catch (e) {
    await audit(q, "order", `Stop check failed: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`);
  }
  return rep;
}

export async function snapshotEquity(q: Queryable, broker: Broker): Promise<{ equity: number; cash: number }> {
  const a = await broker.account();
  const p = await broker.positions();
  await q.query("insert into anchor.snapshots (equity, cash, long_value, positions, buying_power) values ($1,$2,$3,$4,$5)", [a.equity, a.cash, p.reduce((s, x) => s + x.marketValue, 0), p.length, a.buyingPower]);
  return { equity: a.equity, cash: a.cash };
}

/** After a trade closes, the source that led to it earns or loses trust. This is the "learn from what happened" loop. */
export async function learn(q: Queryable): Promise<number> {
  const rows = await q.query<Row>("select id, source_id, return_pct from anchor.trades where status = 'closed' and learned = false and source_id is not null order by exit_at");
  let done = 0;
  for (const r of rows) {
    const s = (await q.query<Row>("select alpha, beta from anchor.sources where id = $1", [r.source_id]))[0];
    if (!s) continue;
    const ret = n(r.return_pct);
    const a0 = n(s.alpha), b0 = n(s.beta);
    const u = updateTrust(a0, b0, ret);
    await q.query("update anchor.sources set alpha = $2, beta = $3 where id = $1", [r.source_id, u.alpha, u.beta]);
    await q.query(
      "insert into anchor.source_trust_log (source_id, trade_id, outcome, return_pct, alpha_before, beta_before, alpha_after, beta_after, trust_before, trust_after, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [r.source_id, r.id, u.outcome, ret, a0, b0, u.alpha, u.beta, trustOf(a0, b0), trustOf(u.alpha, u.beta), `Trade closed ${ret >= 0 ? "+" : ""}${ret.toFixed(2)}%: ${u.outcome}.`],
    );
    await q.query("update anchor.trades set learned = true where id = $1", [r.id]);
    done++;
  }
  if (done) await audit(q, "learn", `Updated source trust from ${done} closed trade(s).`);
  return done;
}

export { nyParts };

/**
 * Any position held at the broker that no trade record tracks (a crash, a manual order) would escape the three-day rule.
 * It is adopted as a trade that is already past its time limit, so the monitor sells it on its next pass.
 */
export async function sweepOrphans(q: Queryable, broker: Broker, now: Date): Promise<number> {
  const pos = await broker.positions();
  if (pos.length === 0) return 0;
  const tracked = new Set((await tradesByStatus(q, ["submitted", "open", "closing"])).map((t) => t.ticker.toUpperCase()));
  let adopted = 0;
  for (const p of pos) {
    if (tracked.has(p.symbol.toUpperCase()) || p.qty <= 0) continue;
    const yesterday = new Date(now.getTime() - 36 * 3600_000);
    await q.query(
      `insert into anchor.trades (ticker, status, qty, reason, entry_at, entry_price, exit_by, note)
       values ($1,'open',$2,$3,$4,$5,$6,$7)`,
      [p.symbol.toUpperCase(), p.qty, `Position found at the broker with no matching trade record (${p.qty} shares). It is sold now so that no holding escapes the three-day rule.`, now.toISOString(), p.avgEntry, nyDate(yesterday), "Adopted by the orphan sweeper."],
    );
    await audit(q, "sweep", `Found an untracked position in ${p.symbol} (${p.qty} shares); adopted it for immediate sale.`);
    adopted++;
  }
  return adopted;
}
