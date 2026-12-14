/** Display helpers shared by server and client components. Money uses a real minus sign and tabular figures in CSS. */

const MINUS = "−";

const nf = (min: number, max = min) => new Intl.NumberFormat("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });
const usdFmt = new Map<number, Intl.NumberFormat>();
const usdFormatter = (d: number): Intl.NumberFormat => {
  let f = usdFmt.get(d);
  if (!f) usdFmt.set(d, (f = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: d, maximumFractionDigits: d })));
  return f;
};
const inrFmt = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

const clean = (v: number): number => (Number.isFinite(v) ? v : 0);

export const fmtUsd = (v: number, d = 2): string => {
  const x = clean(v);
  return (x < 0 && Math.abs(x) >= 0.5 * 10 ** -d ? MINUS : "") + usdFormatter(d).format(Math.abs(x));
};
export const fmtSignedUsd = (v: number, d = 2): string => {
  const x = clean(v);
  const rounded = Math.abs(x) < 0.5 * 10 ** -d;
  return (rounded ? "" : x < 0 ? MINUS : "+") + usdFormatter(d).format(Math.abs(x));
};
export const fmtPct = (v: number, d = 2): string => {
  const x = clean(v);
  return (x < 0 && Math.abs(x) >= 0.5 * 10 ** -d ? MINUS : "") + nf(d).format(Math.abs(x)) + "%";
};
export const fmtSignedPct = (v: number, d = 2): string => {
  const x = clean(v);
  const rounded = Math.abs(x) < 0.5 * 10 ** -d;
  return (rounded ? "" : x < 0 ? MINUS : "+") + nf(d).format(Math.abs(x)) + "%";
};
export const fmtInr = (v: number): string => inrFmt.format(clean(v)).replace("₹", "₹");
export const fmtInt = (v: number): string => nf(0).format(Math.round(clean(v)));
export const fmtNum = (v: number, d = 2): string => nf(d).format(clean(v));
/** Price with up to 4 decimals but at least 2 (for sub-cent LLM costs use fmtUsd4). */
export const fmtUsd4 = (v: number): string => fmtUsd(v, 4);

export type NumKind = "usd" | "usd0" | "usd4" | "signedUsd" | "signedUsd0" | "pct" | "signedPct" | "int" | "inr";
export function formatKind(kind: NumKind, v: number): string {
  switch (kind) {
    case "usd": return fmtUsd(v, 2);
    case "usd0": return fmtUsd(v, 0);
    case "usd4": return fmtUsd(v, 4);
    case "signedUsd": return fmtSignedUsd(v, 2);
    case "signedUsd0": return fmtSignedUsd(v, 0);
    case "pct": return fmtPct(v, 2);
    case "signedPct": return fmtSignedPct(v, 2);
    case "int": return fmtInt(v);
    case "inr": return fmtInr(v);
  }
}

export type Tone = "gain" | "loss" | "flat";
export const tone = (v: number | null | undefined, eps = 0.005): Tone => (v == null || !Number.isFinite(v) || Math.abs(v) < eps ? "flat" : v > 0 ? "gain" : "loss");

const NY = "America/New_York";
const dFmt = new Intl.DateTimeFormat("en-US", { timeZone: NY, month: "short", day: "numeric" });
const dtFmt = new Intl.DateTimeFormat("en-US", { timeZone: NY, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
const dowFmt = new Intl.DateTimeFormat("en-US", { timeZone: NY, weekday: "short", month: "short", day: "numeric" });

/** "Dec 11" in New York time. */
export const fmtDate = (isoOrDate: string | null | undefined): string => (isoOrDate ? dFmt.format(parse(isoOrDate)) : "n/a");
/** "Dec 11, 9:35 AM ET". */
export const fmtDateTime = (isoOrDate: string | null | undefined): string => (isoOrDate ? `${dtFmt.format(parse(isoOrDate))} ET` : "n/a");
/** "Fri, Dec 11". */
export const fmtDayLong = (isoOrDate: string): string => dowFmt.format(parse(isoOrDate));

/** A plain YYYY-MM-DD is read as noon UTC so the New York date never slips a day. */
function parse(v: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00Z`) : new Date(v);
}

export const EXIT_LABEL: Record<string, string> = {
  time_limit: "Sold on schedule (maximum holding time reached)",
  stop_loss: "Sold early to limit the loss (stop-loss)",
  take_profit: "Sold at the profit target",
  pilot_end: "Sold at the end of the pilot",
  conditions_tightened: "Sold because the rules were tightened",
};
export const EXIT_SHORT: Record<string, string> = {
  time_limit: "Time limit",
  stop_loss: "Stop-loss",
  take_profit: "Profit target",
  pilot_end: "Pilot end",
  conditions_tightened: "Rules tightened",
};
export const exitLabel = (r: string | null | undefined): string => (r ? EXIT_LABEL[r] ?? r.replace(/_/g, " ") : "");
export const exitShort = (r: string | null | undefined): string => (r ? EXIT_SHORT[r] ?? r.replace(/_/g, " ") : "");

export const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  closing: "Closing",
  closed: "Closed",
  planned: "Planned",
  submitted: "Submitted",
  cancelled: "Not taken",
  failed: "Not taken",
};

/** Keeps the first sentence (or `max` characters) of a longer written reason. */
export function firstSentence(text: string, max = 190): string {
  const t = text.replace(/\s+/g, " ").trim();
  const m = t.match(/^.*?[.!?](\s|$)/);
  const s = m ? m[0].trim() : t;
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

/** Whole days between two ISO instants, at least 0. */
export const daysBetween = (a: string, b: string): number => Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000));
