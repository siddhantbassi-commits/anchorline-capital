import type { Conditions } from "./conditions";

/** How much we believe each kind of news moves a stock in our direction, before anything about the source or timing. */
export const EVENT_PRIORS: Record<string, number> = {
  guidance_raise: 0.78,
  earnings_beat: 0.68,
  fda_approval: 0.72,
  contract_win: 0.62,
  acquisition_target: 0.5,
  buyback: 0.52,
  analyst_upgrade: 0.48,
  insider_buying: 0.5,
  product_launch: 0.42,
  partnership: 0.42,
  dividend_increase: 0.45,
  index_inclusion: 0.5,
  other_positive: 0.3,
};

export const POSITIVE_TYPES = Object.keys(EVENT_PRIORS);

export interface ScoreInput {
  eventType: string;
  /** Model's 0 to 1 view that the news is real, new and material. Never used raw: it is shrunk and cross-checked. */
  confidence: number;
  /** Model's 0 to 1 view of how big the news is for this company. */
  magnitude: number;
  /** Beta posterior counts for the source. */
  alpha: number;
  beta: number;
  ageHours: number;
  /** Percent move since the previous close (pre-market or last). Null when unknown. */
  gapPct: number | null;
  /** Rules (keyword) reading agrees with the model's event type. */
  rulesAgree: boolean;
  injectionFlag: boolean;
}

export interface ScoreResult {
  score: number;
  parts: Record<string, number>;
  skip: string | null;
}

export const trustOf = (alpha: number, beta: number): number => alpha / Math.max(1e-9, alpha + beta);
/** Prior 0.5 maps to 1.0; a source that keeps leading us wrong (0.2) counts about 0.64; a good one (0.8) about 1.36. */
export const trustFactor = (alpha: number, beta: number): number => Math.min(1.5, Math.max(0.3, 0.4 + 1.2 * trustOf(alpha, beta)));
export const freshness = (ageHours: number): number => Math.exp(-Math.max(0, ageHours) / 20);

export function scoreCandidate(i: ScoreInput): ScoreResult {
  const prior = EVENT_PRIORS[i.eventType];
  const parts: Record<string, number> = {};
  if (prior == null) return { score: 0, parts, skip: `Event type "${i.eventType}" is not one we trade.` };
  if (i.injectionFlag) return { score: 0, parts, skip: "The text contained instructions aimed at an AI reader; not traded." };

  // The model's own confidence is shrunk towards 0.5 because models are over-confident (a test returned 1.0 on a simple case).
  const conf = 0.5 + (Math.min(1, Math.max(0, i.confidence)) - 0.5) * 0.6;
  const mag = 0.5 + Math.min(1, Math.max(0, i.magnitude)) * 0.5;
  const trust = trustFactor(i.alpha, i.beta);
  const fresh = freshness(i.ageHours);
  parts.prior = prior;
  parts.confidence = conf;
  parts.magnitude = mag;
  parts.trust = trust;
  parts.freshness = fresh;

  let priced = 1;
  if (i.gapPct != null) {
    if (i.gapPct >= 12) return { score: 0, parts, skip: `Already up ${i.gapPct.toFixed(1)}%: the news looks priced in.` };
    if (i.gapPct <= -6) return { score: 0, parts, skip: `Down ${Math.abs(i.gapPct).toFixed(1)}% despite the news: the market disagrees.` };
    if (i.gapPct > 6) priced = 0.5;
    else if (i.gapPct > 3) priced = 0.8;
    else if (i.gapPct < -2.5) priced = 0.6;
  }
  parts.notPricedIn = priced;
  const agree = i.rulesAgree ? 1 : 0.75;
  parts.agreement = agree;

  const score = prior * conf * mag * trust * fresh * priced * agree * 1.9;
  return { score: Math.round(score * 1000) / 1000, parts, skip: null };
}

/**
 * Lowers the minimum score a little when we are behind the pace needed for 20 completed trades,
 * never below a floor, and never lowers any safety rule. A trade still needs a verified, material, positive event.
 */
export function effectiveMinScore(base: number, completedOrOpen: number, target: number, sessionsLeft: number): { min: number; note: string } {
  const need = Math.max(0, target - completedOrOpen);
  if (need === 0 || sessionsLeft <= 0) return { min: base, note: "" };
  const perSession = need / sessionsLeft;
  const relax = Math.min(0.12, Math.max(0, (perSession - 4) * 0.03));
  const floor = Math.max(0.18, base - 0.12);
  const min = Math.max(floor, base - relax);
  return { min, note: relax > 0 ? `Behind the pace for ${target} trades (${need} still needed in ${sessionsLeft} sessions), so the minimum score is ${min.toFixed(2)} instead of ${base.toFixed(2)}.` : "" };
}

export interface RankedCandidate {
  ticker: string;
  eventId: number;
  score: number;
  [k: string]: unknown;
}

/** Highest score first, one candidate per ticker, skipping stocks already held or traded recently. */
export function pickCandidates<T extends RankedCandidate>(cands: T[], minScore: number, slots: number, blockedTickers: Set<string>): { chosen: T[]; rejected: { c: T; why: string }[] } {
  const sorted = [...cands].sort((a, b) => b.score - a.score);
  const chosen: T[] = [];
  const rejected: { c: T; why: string }[] = [];
  const seen = new Set<string>();
  for (const c of sorted) {
    const t = c.ticker.toUpperCase();
    if (seen.has(t)) {
      rejected.push({ c, why: "A stronger item for the same stock was already chosen." });
      continue;
    }
    seen.add(t);
    if (blockedTickers.has(t)) {
      rejected.push({ c, why: "Already held, or traded in the last few days." });
      continue;
    }
    if (c.score < minScore) {
      rejected.push({ c, why: `Score ${c.score.toFixed(2)} is below the minimum ${minScore.toFixed(2)}.` });
      continue;
    }
    if (chosen.length >= slots) {
      rejected.push({ c, why: "No free slot left today." });
      continue;
    }
    chosen.push(c);
  }
  return { chosen, rejected };
}

/** Bayesian update of a source after a closed trade. Wins add to alpha, losses to beta, weighted by how large the move was. */
export function updateTrust(alpha: number, beta: number, returnPct: number): { alpha: number; beta: number; outcome: "win" | "loss" | "flat" } {
  const w = 1 + Math.min(1, Math.abs(returnPct) / 4);
  if (returnPct > 0.3) return { alpha: alpha + w, beta, outcome: "win" };
  if (returnPct < -0.3) return { alpha, beta: beta + w, outcome: "loss" };
  return { alpha: alpha + 0.15, beta: beta + 0.15, outcome: "flat" };
}

export function conditionsMinScore(c: Conditions): number {
  return c.minScore;
}
