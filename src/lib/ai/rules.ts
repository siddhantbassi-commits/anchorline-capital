/**
 * A plain keyword reading of a headline. It is the cross-check on the model: when the two disagree about direction
 * the item is not traded, and when they disagree about the type the score is reduced. Cheap, boring and deterministic on purpose.
 */

const POSITIVE: [string, RegExp][] = [
  ["guidance_raise", /\b(?:raises?|raised|raising|lifts?|lifted|boosts?|boosted|increases?|hikes?|upgrades?)\b.{0,40}\b(?:guidance|outlook|forecast|full[- ]year|fy\d*|profit (?:target|forecast))/i],
  ["earnings_beat", /\b(?:beats?|tops?|topped|exceeds?|exceeded|surpass(?:es|ed)?|smashes?)\b.{0,40}\b(?:estimates?|expectations?|forecasts?|consensus|views?)|\brecord (?:quarter|revenue|earnings|results|sales|profit)|\b(?:earnings|eps|revenue|sales) (?:beat|surge|jump|soar|top)/i],
  ["fda_approval", /\bfda\b.{0,30}\b(?:approv|clear|grants?|accept)|\bfda approval|\bapproved by the fda|\bbreakthrough therapy designation|\bpositive (?:phase|topline|top-line|pivotal)/i],
  ["contract_win", /\b(?:wins?|won|awarded|awards?|secures?|secured|lands?|selected (?:by|for|as)|signs?)\b.{0,40}\b(?:contract|deal|order|agreement|award|\$\d)/i],
  ["acquisition_target", /\b(?:to be acquired|agrees? to be (?:acquired|bought)|to be taken private|takeover (?:bid|offer)|buyout offer|definitive agreement to be acquired|receives? (?:a )?(?:takeover|buyout|acquisition) (?:offer|proposal))\b/i],
  ["buyback", /\b(?:share|stock) (?:repurchase|buyback)|\bbuyback (?:program|plan|authorization)|\bauthoriz\w+ .{0,30}repurchase/i],
  ["analyst_upgrade", /\bupgrade[sd]?\b.{0,30}\b(?:to )?(?:buy|outperform|overweight|strong buy|positive|top pick)|\braises? (?:its )?price target|\bprice target (?:raised|boosted|hiked)/i],
  ["insider_buying", /\binsider (?:buy|purchase)|\b(?:ceo|cfo|director|chairman)\b.{0,25}\b(?:buys|bought|purchases|purchased)\b.{0,25}\bshares/i],
  ["dividend_increase", /\b(?:raises?|increases?|hikes?|boosts?)\b.{0,20}\bdividend/i],
  ["index_inclusion", /\b(?:added to|to join|joins|set to join|inclusion in)\b.{0,25}\b(?:s&p|nasdaq-100|dow|index)/i],
  ["partnership", /\b(?:partnership|collaboration|strategic alliance)\b/i],
  ["product_launch", /\b(?:launches|unveils|introduces|debuts)\b/i],
];

const NEGATIVE =
  /\b(?:cuts?|lowers?|slashes|reduces?|trims?|withdraws?|suspends?|downgrades?|misses|missed|falls short|warns?|warning|plunges?|tumbles?|sinks?|slides?|drops?|recall|probe|investigation|subpoena|lawsuit|sued|fraud|bankruptcy|chapter 11|delist|layoffs?|resigns?|steps down|halts?|setback|rejects?|rejected|declines?|disappoint\w*|fined|penalty|short seller|data breach|cyberattack|outage)\b/i;

export interface RulesRead {
  type: string | null;
  negative: boolean;
}

export function rulesRead(text: string): RulesRead {
  const negative = NEGATIVE.test(text);
  for (const [t, re] of POSITIVE) if (re.test(text)) return { type: t, negative };
  return { type: null, negative };
}
