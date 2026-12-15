import { canonSector } from "./sectors";
import { z } from "zod";

/**
 * The pilot's conditions as data. Version 1 is the committee's rules from the brief. Karthik's emails create new versions.
 * An email can change numbers within ABSOLUTE_RAILS, never the rails themselves: paper account only, long only,
 * no borrowing (orders are sized from cash, never buying power) and a minimum cash floor.
 */

export const Conditions = z.object({
  /** Largest share of the portfolio one stock may be, in percent. Brief: 10. */
  maxPositionPct: z.number(),
  /** Target size of a new position, percent of portfolio. Always kept under maxPositionPct. */
  entryPositionPct: z.number(),
  /** A position must be sold within this many trading days. Brief: 3. */
  maxHoldTradingDays: z.number().int(),
  /** Share of the portfolio that must stay in cash. */
  cashReservePct: z.number(),
  maxOpenPositions: z.number().int(),
  maxNewTradesPerDay: z.number().int(),
  /** Minimum score for a trade (0 to about 1). */
  minScore: z.number(),
  tradingEnabled: z.boolean(),
  excludedTickers: z.array(z.string()),
  excludedSectors: z.array(z.string()),
  /** When set, only these tickers may be bought. */
  onlyTickers: z.array(z.string()).nullable(),
  minPrice: z.number(),
  minAvgDollarVolume: z.number(),
  stopLossPct: z.number(),
  takeProfitPct: z.number(),
  /** Free text kept for the audit trail. */
  notes: z.array(z.string()),
});
export type Conditions = z.infer<typeof Conditions>;

export const INITIAL_CONDITIONS: Conditions = {
  maxPositionPct: 10,
  entryPositionPct: 4.5,
  maxHoldTradingDays: 3,
  cashReservePct: 15,
  maxOpenPositions: 14,
  maxNewTradesPerDay: 8,
  minScore: 0.3,
  tradingEnabled: true,
  excludedTickers: [],
  excludedSectors: [],
  onlyTickers: null,
  minPrice: 5,
  minAvgDollarVolume: 20_000_000,
  stopLossPct: 3.5,
  takeProfitPct: 5,
  notes: ["Version 1: the committee's rules from the pilot brief."],
};

/** Limits no email can move. */
export const ABSOLUTE_RAILS = {
  maxPositionPct: { min: 1, max: 25 },
  maxHoldTradingDays: { min: 1, max: 5 },
  cashReservePct: { min: 3, max: 95 },
  maxOpenPositions: { min: 1, max: 40 },
  maxNewTradesPerDay: { min: 0, max: 25 },
  stopLossPct: { min: 0.5, max: 15 },
  takeProfitPct: { min: 0.5, max: 50 },
  minScore: { min: 0.05, max: 0.95 },
} as const;

/** A change an email asked for: any subset of the fields, plus list edits. */
export const ConditionPatch = z.object({
  maxPositionPct: z.number().optional(),
  entryPositionPct: z.number().optional(),
  maxHoldTradingDays: z.number().int().optional(),
  cashReservePct: z.number().optional(),
  maxOpenPositions: z.number().int().optional(),
  maxNewTradesPerDay: z.number().int().optional(),
  minScore: z.number().optional(),
  tradingEnabled: z.boolean().optional(),
  addExcludedTickers: z.array(z.string()).optional(),
  removeExcludedTickers: z.array(z.string()).optional(),
  addExcludedSectors: z.array(z.string()).optional(),
  removeExcludedSectors: z.array(z.string()).optional(),
  onlyTickers: z.array(z.string()).nullable().optional(),
  stopLossPct: z.number().optional(),
  takeProfitPct: z.number().optional(),
});
export type ConditionPatch = z.infer<typeof ConditionPatch>;

export interface MergeResult {
  next: Conditions;
  /** Plain-language lines describing what changed. */
  changes: string[];
  /** Lines describing anything we could not apply as asked. */
  adjusted: string[];
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const normTicker = (t: string): string => t.trim().toUpperCase().replace(/[^A-Z.\-]/g, "");
const normSector = (s: string): string => canonSector(s);

export function mergeConditions(prev: Conditions, patch: ConditionPatch): MergeResult {
  const next: Conditions = { ...prev, excludedTickers: [...prev.excludedTickers], excludedSectors: [...prev.excludedSectors], notes: [...prev.notes] };
  const changes: string[] = [];
  const adjusted: string[] = [];

  const num = (key: keyof typeof ABSOLUTE_RAILS, label: string, unit: string, round = false): void => {
    const asked = (patch as Record<string, unknown>)[key];
    if (typeof asked !== "number" || !Number.isFinite(asked)) return;
    const r = ABSOLUTE_RAILS[key];
    let v = clamp(asked, r.min, r.max);
    if (round) v = Math.round(v);
    if (v !== asked) adjusted.push(`${label}: asked for ${asked}${unit}, kept inside the safe range at ${v}${unit}.`);
    if (v !== (prev as Record<string, unknown>)[key]) {
      (next as Record<string, unknown>)[key] = v;
      changes.push(`${label}: ${(prev as Record<string, unknown>)[key]}${unit} to ${v}${unit}.`);
    }
  };

  num("maxPositionPct", "Largest share of the portfolio in one stock", "%");
  num("maxHoldTradingDays", "Longest holding period", " trading days", true);
  num("cashReservePct", "Cash kept in reserve", "%");
  num("maxOpenPositions", "Most positions open at once", "", true);
  num("maxNewTradesPerDay", "Most new trades per day", "", true);
  num("stopLossPct", "Stop loss", "%");
  num("takeProfitPct", "Take profit", "%");
  num("minScore", "Minimum conviction score", "");

  if (typeof patch.entryPositionPct === "number" && Number.isFinite(patch.entryPositionPct)) {
    const v = clamp(patch.entryPositionPct, 0.5, 25);
    if (v !== next.entryPositionPct) {
      changes.push(`Target size of a new position: ${next.entryPositionPct}% to ${v}%.`);
      next.entryPositionPct = v;
    }
  }
  if (typeof patch.tradingEnabled === "boolean" && patch.tradingEnabled !== next.tradingEnabled) {
    next.tradingEnabled = patch.tradingEnabled;
    changes.push(patch.tradingEnabled ? "New buying resumed." : "New buying paused. Open positions are still sold on schedule.");
  }
  for (const t of (patch.addExcludedTickers ?? []).map(normTicker).filter(Boolean)) {
    if (!next.excludedTickers.includes(t)) {
      next.excludedTickers.push(t);
      changes.push(`Will not buy ${t}.`);
    }
  }
  for (const t of (patch.removeExcludedTickers ?? []).map(normTicker).filter(Boolean)) {
    if (next.excludedTickers.includes(t)) {
      next.excludedTickers = next.excludedTickers.filter((x) => x !== t);
      changes.push(`${t} may be bought again.`);
    }
  }
  for (const raw of patch.addExcludedSectors ?? []) {
    const s = normSector(raw);
    if (!s) continue;
    if (!next.excludedSectors.includes(s)) {
      next.excludedSectors.push(s);
      changes.push(`Will not buy ${s} stocks${raw.trim().toLowerCase() !== s ? ` (this covers what you called "${raw.trim()}")` : ""}.`);
    }
  }
  for (const s of (patch.removeExcludedSectors ?? []).map(normSector).filter(Boolean)) {
    if (next.excludedSectors.includes(s)) {
      next.excludedSectors = next.excludedSectors.filter((x) => x !== s);
      changes.push(`${s} stocks may be bought again.`);
    }
  }
  if (patch.onlyTickers !== undefined) {
    const list = patch.onlyTickers === null ? null : patch.onlyTickers.map(normTicker).filter(Boolean);
    next.onlyTickers = list && list.length ? list : null;
    changes.push(next.onlyTickers ? `Only these may be bought: ${next.onlyTickers.join(", ")}.` : "No restriction to a fixed list of stocks.");
  }

  // The new-position target can never exceed the cap. Keep it safely under so price drift does not breach the cap.
  const safeTarget = Math.max(0.5, Math.min(next.entryPositionPct, next.maxPositionPct * 0.8));
  if (safeTarget !== next.entryPositionPct) {
    next.entryPositionPct = Math.round(safeTarget * 100) / 100;
    changes.push(`Target size of a new position is now ${next.entryPositionPct}% so it stays under the ${next.maxPositionPct}% cap.`);
  }
  return { next, changes, adjusted };
}

export function describeConditions(c: Conditions): string[] {
  const out = [
    `No single stock above ${c.maxPositionPct}% of the portfolio (new positions are sized at about ${c.entryPositionPct}%).`,
    `Every position sold within ${c.maxHoldTradingDays} trading days.`,
    `At least ${c.cashReservePct}% kept in cash; orders are sized from cash only, never borrowed money.`,
    `At most ${c.maxOpenPositions} open positions and ${c.maxNewTradesPerDay} new trades a day.`,
    `Stop loss ${c.stopLossPct}%, take profit ${c.takeProfitPct}%.`,
    c.tradingEnabled ? "New buying is on." : "New buying is paused.",
  ];
  if (c.excludedTickers.length) out.push(`Not buying: ${c.excludedTickers.join(", ")}.`);
  if (c.excludedSectors.length) out.push(`Avoiding sectors: ${c.excludedSectors.join(", ")}.`);
  if (c.onlyTickers) out.push(`Only buying: ${c.onlyTickers.join(", ")}.`);
  return out;
}
