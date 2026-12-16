import { addTradingDays, EARLY_CLOSE, lastTradingDayOnOrBefore, nyDate, nyParts, tradingDaysBetween } from "../time";

/** The date by which the pilot wants 20 completed trades. Positions bought before it that would otherwise run past it are sold by it (still within the three-day limit). */
export const PACE_DEADLINE = "2026-12-18";

/** The last trading day a position may be held: the entry day counts as day one, so a 3-day limit means entry + 2 trading days. */
export function computeExitBy(entryDate: string, maxHoldTradingDays: number): string {
  const normal = addTradingDays(entryDate, Math.max(1, maxHoldTradingDays) - 1);
  return entryDate <= PACE_DEADLINE && normal > PACE_DEADLINE ? PACE_DEADLINE : normal;
}

export interface OpenTradeView {
  ticker: string;
  entryDate: string;
  exitBy: string;
  entryPrice: number;
  stopPrice: number | null;
  targetPrice: number | null;
}

export interface ExitVerdict {
  exit: boolean;
  reason: "time_limit" | "stop_loss" | "take_profit" | "pilot_end" | "conditions_tightened" | "none";
  detail: string;
}

/** At or after this New York time on the last allowed day, everything left is sold. */
export const FORCE_EXIT_NY_MINUTES = 15 * 60 + 40;
/** On a half day the market closes at 1 PM, so the forced sell moves to 12:40 PM. */
export const forceExitMinutes = (date: string): number => (EARLY_CLOSE.has(date) ? 12 * 60 + 40 : FORCE_EXIT_NY_MINUTES);

export function exitVerdict(
  t: OpenTradeView,
  price: number | null,
  now: Date,
  maxHoldTradingDays: number,
  pilotEnd: string | null,
): ExitVerdict {
  const today = nyDate(now);
  const p = nyParts(now);
  const minutes = p.hh * 60 + p.mm;
  // A tightened hold limit applies to positions already open.
  const limit = computeExitBy(t.entryDate, maxHoldTradingDays);
  const exitBy = limit < t.exitBy ? limit : t.exitBy;
  const tightened = limit < t.exitBy;

  if (today > exitBy) return { exit: true, reason: tightened ? "conditions_tightened" : "time_limit", detail: `Past the last allowed day (${exitBy}).` };
  if (today === exitBy && minutes >= forceExitMinutes(today)) return { exit: true, reason: tightened ? "conditions_tightened" : "time_limit", detail: `Last allowed day (${exitBy}): selling before the close.` };
  if (pilotEnd && today >= lastTradingDayOnOrBefore(pilotEnd) && minutes >= forceExitMinutes(today)) return { exit: true, reason: "pilot_end", detail: `Last trading day of the pilot (the pilot runs to ${pilotEnd}).` };
  if (price != null && price > 0) {
    if (t.stopPrice != null && price <= t.stopPrice) return { exit: true, reason: "stop_loss", detail: `Price $${price.toFixed(2)} reached the stop at $${t.stopPrice.toFixed(2)}.` };
    if (t.targetPrice != null && price >= t.targetPrice) return { exit: true, reason: "take_profit", detail: `Price $${price.toFixed(2)} reached the target at $${t.targetPrice.toFixed(2)}.` };
  }
  return { exit: false, reason: "none", detail: "" };
}

/** Trading days a position has been held, counting the entry day as day 1. */
export const heldDays = (entryDate: string, today: string): number => tradingDaysBetween(entryDate, today) + 1;
