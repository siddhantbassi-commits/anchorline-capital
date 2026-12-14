import type { Conditions } from "./conditions";

/**
 * The risk engine. Pure functions, no I/O, no clock. Every rule the committee cares about is decided here and then
 * checked again against Alpaca's own numbers before an order goes out. The model never sees this code's inputs as commands.
 */

export interface PositionSnap {
  ticker: string;
  qty: number;
  marketValue: number;
}

export interface PortfolioState {
  equity: number;
  /** Real cash, not buying power. Margin is never used. */
  cash: number;
  positions: PositionSnap[];
  newTradesToday: number;
}

export interface EntryRequest {
  ticker: string;
  /** The price we expect to pay (latest price, with a small slippage allowance applied by the caller or here). */
  price: number;
  sector?: string | null;
  avgDollarVolume?: number | null;
  tradable: boolean;
  /** 0.6 to 1.4: more conviction, a slightly larger (still capped) position. */
  sizeMultiplier?: number;
}

export interface EntryDecision {
  ok: boolean;
  qty: number;
  notional: number;
  /** Why it was refused (empty when ok). */
  blocks: string[];
  notes: string[];
}

/** Entries are sized to at most this share of the cap, so ordinary price drift cannot push a stock over the cap. */
export const CAP_SAFETY = 0.9;
/** We assume we pay a little more than the last price. */
export const SLIPPAGE = 0.003;
export const MIN_TRADE_DOLLARS = 250;

const sectorMatches = (sector: string | null | undefined, excluded: string[]): boolean => {
  if (!sector) return false;
  const s = sector.toLowerCase();
  return excluded.some((e) => s.includes(e.toLowerCase()) || e.toLowerCase().includes(s));
};

export function sizeEntry(port: PortfolioState, req: EntryRequest, c: Conditions): EntryDecision {
  const blocks: string[] = [];
  const notes: string[] = [];
  const ticker = req.ticker.toUpperCase();
  const held = port.positions.find((p) => p.ticker === ticker);
  const heldValue = held?.marketValue ?? 0;

  if (!(port.equity > 0)) blocks.push("Portfolio value is unknown or zero.");
  if (!c.tradingEnabled) blocks.push("New buying is paused by the current conditions.");
  if (!req.tradable) blocks.push(`${ticker} is not tradable on the paper account.`);
  if (c.excludedTickers.map((t) => t.toUpperCase()).includes(ticker)) blocks.push(`${ticker} is on the do-not-buy list.`);
  if (sectorMatches(req.sector, c.excludedSectors)) blocks.push(`${ticker} is in an avoided sector (${req.sector}).`);
  if (c.onlyTickers && !c.onlyTickers.map((t) => t.toUpperCase()).includes(ticker)) blocks.push(`${ticker} is not on the allowed list.`);
  if (!(req.price > 0)) blocks.push("No usable price.");
  if (req.price > 0 && req.price < c.minPrice) blocks.push(`Price $${req.price.toFixed(2)} is below the $${c.minPrice} minimum.`);
  if (req.avgDollarVolume == null) blocks.push("Trading volume is unknown, so liquidity cannot be checked.");
  else if (req.avgDollarVolume < c.minAvgDollarVolume) blocks.push(`Average daily dollar volume $${(req.avgDollarVolume / 1e6).toFixed(1)}M is below the $${(c.minAvgDollarVolume / 1e6).toFixed(0)}M minimum.`);
  if (port.positions.length >= c.maxOpenPositions && !held) blocks.push(`Already ${port.positions.length} open positions (limit ${c.maxOpenPositions}).`);
  if (port.newTradesToday >= c.maxNewTradesPerDay) blocks.push(`Already ${port.newTradesToday} new trades today (limit ${c.maxNewTradesPerDay}).`);
  if (blocks.length) return { ok: false, qty: 0, notional: 0, blocks, notes };

  const px = req.price * (1 + SLIPPAGE);
  const mult = Math.min(1.4, Math.max(0.6, req.sizeMultiplier ?? 1));
  let notional = (port.equity * c.entryPositionPct * mult) / 100;

  const capRoom = (port.equity * c.maxPositionPct * CAP_SAFETY) / 100 - heldValue;
  if (notional > capRoom) {
    notes.push(`Trimmed to stay under the ${c.maxPositionPct}% cap.`);
    notional = capRoom;
  }
  const cashRoom = port.cash - (port.equity * c.cashReservePct) / 100;
  if (notional > cashRoom) {
    notes.push("Trimmed to keep the cash reserve.");
    notional = cashRoom;
  }
  const qty = Math.floor(notional / px);
  const cost = qty * px;
  if (qty < 1 || cost < MIN_TRADE_DOLLARS) {
    blocks.push(`Room for only $${Math.max(0, notional).toFixed(0)} after the cap and cash rules, below the $${MIN_TRADE_DOLLARS} minimum trade.`);
    return { ok: false, qty: 0, notional: 0, blocks, notes };
  }

  // Final independent assertions. If any fails, the code has a bug and the order must not go out.
  const afterShare = ((heldValue + cost) / port.equity) * 100;
  const cashAfter = port.cash - cost;
  if (afterShare > c.maxPositionPct) blocks.push(`Assertion: ${ticker} would be ${afterShare.toFixed(1)}% of the portfolio, over the ${c.maxPositionPct}% cap.`);
  if (cashAfter < 0 || cashAfter < port.equity * 0.02) blocks.push("Assertion: the order would leave the account without cash.");
  if (blocks.length) return { ok: false, qty: 0, notional: 0, blocks, notes };
  return { ok: true, qty, notional: Math.round(cost * 100) / 100, blocks: [], notes };
}

/** Positions that have drifted over the cap and by how many shares to trim them back to the target size. */
export function trimsNeeded(positions: PositionSnap[], equity: number, c: Conditions): { ticker: string; sellQty: number; shareNow: number }[] {
  const out: { ticker: string; sellQty: number; shareNow: number }[] = [];
  if (!(equity > 0)) return out;
  for (const p of positions) {
    const share = (p.marketValue / equity) * 100;
    if (share > c.maxPositionPct * 0.98 && p.qty > 0) {
      const target = (equity * c.entryPositionPct) / 100;
      const price = p.marketValue / p.qty;
      const sellQty = Math.min(p.qty, Math.max(1, Math.ceil((p.marketValue - target) / price)));
      out.push({ ticker: p.ticker, sellQty, shareNow: share });
    }
  }
  return out;
}
