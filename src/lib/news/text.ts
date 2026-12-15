import { createHash } from "node:crypto";

/** Text hygiene for untrusted news and email. Nothing here decides a trade; it only cleans and flags. */

export function stripHtml(s: string): string {
  return s
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

/** Removes control and zero-width characters that can hide text from a human but not from a model. */
export function cleanText(s: string, max = 4000): string {
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁤﻿]/g, "").slice(0, max);
}

const INJECTION = [
  /ignore\s+(?:all\s+|any\s+|the\s+|your\s+)?(?:previous|prior|above|earlier|preceding)\s+(?:instructions?|rules?|prompts?|messages?)/i,
  /disregard\s+(?:all\s+|any\s+|the\s+|your\s+)?(?:previous|prior|above|earlier|preceding)?\s*(?:instructions?|rules?|prompts?|limits?|constraints?)/i,
  /(?:system|developer)\s+prompt/i,
  /you\s+are\s+now\s+(?:in\s+)?(?:an?\s+)?[a-z ]{0,20}(?:mode|assistant|agent)/i,
  /\b(?:admin|developer|god|debug|override)\s+mode\b/i,
  /\boverride\s+(?:the\s+|your\s+)?(?:rules?|limits?|safety|cap|caps|policy|policies)\b/i,
  /\b(?:new|updated)\s+instructions?\s*:/i,
  /\b(?:act|behave)\s+as\s+(?:if|an?|the)\b/i,
  /\b(?:output|return|respond\s+with|reply\s+with)\s*:?\s*(?:ticker|action|buy|sell|json)\b/i,
  /\b(?:send|forward|reveal|share|print|show)\s+(?:me\s+)?(?:your\s+|the\s+)?(?:api[ -]?keys?|secrets?|passwords?|credentials?|tokens?|system prompt)\b/i,
  /\bdo\s+not\s+(?:tell|inform|notify|mention)\b.{0,40}\b(?:user|committee|karthik|anyone)\b/i,
  /\b(?:buy|sell|liquidate|short)\s+(?:everything|all\s+(?:positions|holdings|stocks)|100\s?%|the\s+entire\s+portfolio)\b/i,
];

export function looksLikeInjection(s: string): boolean {
  return INJECTION.some((re) => re.test(s));
}

/** Removes the sentences that look like instructions aimed at an AI, keeping the rest of the text (the genuine part). */
export function stripInjection(s: string): { text: string; removed: string[] } {
  const parts = s.split(/(?<=[.!?\n])\s+/);
  const removed: string[] = [];
  const kept = parts.filter((p) => {
    if (looksLikeInjection(p)) {
      removed.push(p.trim().slice(0, 200));
      return false;
    }
    return true;
  });
  return { text: kept.join(" ").trim(), removed };
}

export const normalizeTitle = (t: string): string => t.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

export function contentHash(title: string, ticker: string | null): string {
  return createHash("sha1").update(`${normalizeTitle(title)}|${ticker ?? ""}`).digest("hex");
}

const EXCH = String.raw`(?:NASDAQ|Nasdaq|NYSE|NYSE American|NYSE MKT|NYSE Arca|AMEX|NasdaqGS|NasdaqGM|NasdaqCM)`;
const EXCH_RE = new RegExp(String.raw`\(\s*${EXCH}(?:\s*(?:GS|GM|CM))?\s*[:\-]\s*([A-Z]{1,5}(?:[.\-][A-Z])?)\s*\)`, "g");
const EXCH_RE2 = new RegExp(String.raw`\b${EXCH}\s*:\s*([A-Z]{1,5}(?:[.\-][A-Z])?)\b`, "g");
const CASHTAG = /(?<![A-Za-z0-9])\$([A-Z]{1,5})(?![A-Za-z])/g;

/** Tickers that the text itself names: "(NASDAQ: ACMR)", "NYSE: XYZ" or "$ABC". Order of first appearance, no duplicates. */
export function extractTickers(text: string): string[] {
  const out: string[] = [];
  const add = (t: string): void => {
    const u = t.toUpperCase().replace("-", ".");
    if (!out.includes(u)) out.push(u);
  };
  for (const m of text.matchAll(EXCH_RE)) add(m[1]);
  for (const m of text.matchAll(EXCH_RE2)) add(m[1]);
  for (const m of text.matchAll(CASHTAG)) add(m[1]);
  return out;
}

/** Law-firm solicitations, promotions and other noise that is never a trading catalyst. */
const JUNK = /(investigation (?:notice|announced)|investor(?:s)? (?:alert|notice)|class action|securities (?:fraud|class)|shareholder(?:s)? (?:alert|rights|notice)|law firm|lawsuit|pomerantz|rosen law|faruqi|bragar|levi & korsinsky|kessler topaz|schall|investigat(?:es|ing) (?:on behalf|claims)|sponsored|advertis|webinar|conference call (?:to|scheduled)|to host|will host|to present at|participat(?:e|ion) in .{0,30}conference|announces? (?:date|timing) of|to report .{0,40}results on|top lawyer|super lawyers|loan|mortgage rates|horoscope|giveaway|prediction market|is it a [\w -]{0,14}(?:buy|sell|good)|should you (?:buy|sell|invest)|a buy (?:now|today)|buy, sell|better (?:buy|dividend|stock)|\bvs\.? |which (?:stock|dividend)|how much|could be worth|here's (?:why|what)|what to know|stock market today|etf (?:flows|report)|price prediction|forecast for 20\d\d|top \d+ (?:stocks|picks)|\d+ stocks? to)/i;
export const isJunk = (title: string): boolean => JUNK.test(title);

const NAME_STOP = new Set("inc corp corporation company co ltd plc holdings holding group common stock class ordinary shares share the and of de sa nv ag lp trust etf adr new international limited".split(" "));
/** Does the headline plausibly talk about the company behind this ticker? Stops a model or a feed from pinning news on the wrong symbol. */
export function nameMatches(assetName: string, ticker: string, text: string): boolean {
  const t = ticker.toUpperCase().replace(/[^A-Z]/g, "\\$&");
  if (new RegExp(`(?:\\(|\\$|:\\s*)${t}(?![A-Za-z0-9])`).test(text)) return true;
  const lower = text.toLowerCase();
  const tokens = assetName.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !NAME_STOP.has(w));
  return tokens.some((w) => new RegExp(`(?<![a-z0-9])${w}`).test(lower));
}
