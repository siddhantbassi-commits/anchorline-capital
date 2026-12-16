/**
 * Time and the US trading calendar. Everything that depends on "when" goes through here so it can be tested with a fixed clock.
 * Market time is America/New_York. Indian time (IST, UTC+5:30, no DST) is shown beside it for the family office.
 * Alpaca's own calendar is the authority at run time; this local table is the fallback and the unit-test oracle.
 */

export const NY = "America/New_York";
export const IST = "Asia/Kolkata";

/** NYSE full-day closures, 2026 to mid 2027. */
export const HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
/** 13:00 early closes. */
export const EARLY_CLOSE = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);

export interface Parts {
  y: number;
  m: number;
  d: number;
  hh: number;
  mm: number;
  ss: number;
  dow: number; // 0 = Sunday
  date: string; // YYYY-MM-DD in that zone
}

export function partsIn(zone: string, at: Date): Parts {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(at)) o[p.type] = p.value;
  const y = Number(o.year), m = Number(o.month), d = Number(o.day);
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(o.weekday);
  return { y, m, d, hh: Number(o.hour) % 24, mm: Number(o.minute), ss: Number(o.second), dow, date: `${o.year}-${o.month}-${o.day}` };
}

export const nyParts = (at: Date): Parts => partsIn(NY, at);
export const nyDate = (at: Date): string => nyParts(at).date;

/** The UTC instant at which the New York wall clock reads `date` `hh:mm`. Handles daylight saving. */
export function nyWallToUtc(date: string, hh: number, mm = 0, ss = 0): Date {
  const [y, mo, d] = date.split("-").map(Number);
  let guess = Date.UTC(y, mo - 1, d, hh, mm, ss);
  for (let i = 0; i < 3; i++) {
    const p = nyParts(new Date(guess));
    const got = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss);
    const want = Date.UTC(y, mo - 1, d, hh, mm, ss);
    if (got === want) break;
    guess += want - got;
  }
  return new Date(guess);
}

const dayOfWeek = (date: string): number => new Date(`${date}T12:00:00Z`).getUTCDay();

export function addCalendarDays(date: string, n: number): string {
  const t = new Date(`${date}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export function isTradingDay(date: string): boolean {
  const dow = dayOfWeek(date);
  return dow !== 0 && dow !== 6 && !HOLIDAYS.has(date);
}

/** Moves forward (n > 0) or backward (n < 0) by n trading days. n = 0 returns the same date. The start date need not be a trading day. */
export function addTradingDays(date: string, n: number): string {
  let cur = date;
  const step = n < 0 ? -1 : 1;
  let left = Math.abs(n);
  while (left > 0) {
    cur = addCalendarDays(cur, step);
    if (isTradingDay(cur)) left--;
  }
  return cur;
}

/** The last trading day on or before a date (a Sunday pilot end means the Friday before it). */
export function lastTradingDayOnOrBefore(date: string): string {
  let cur = date;
  while (!isTradingDay(cur)) cur = addCalendarDays(cur, -1);
  return cur;
}

export const nextTradingDay = (date: string): string => addTradingDays(date, 1);
export const prevTradingDay = (date: string): string => addTradingDays(date, -1);

/** Number of trading days after `from` up to and including `to` (0 when equal). Negative when `to` is earlier. */
export function tradingDaysBetween(from: string, to: string): number {
  if (from === to) return 0;
  const sign = to > from ? 1 : -1;
  let a = sign > 0 ? from : to;
  const b = sign > 0 ? to : from;
  let n = 0;
  while (a < b) {
    a = addCalendarDays(a, 1);
    if (isTradingDay(a)) n++;
  }
  return n * sign;
}

export type Session = "closed" | "pre" | "open" | "after";

export interface MarketClock {
  session: Session;
  tradingDay: boolean;
  date: string;
  openUtc: Date;
  closeUtc: Date;
  /** Minutes until the next open (when not open) or until the close (when open). */
  minutes: number;
  nextOpenUtc: Date;
}

export function marketTimes(date: string): { open: Date; close: Date } {
  const closeH = EARLY_CLOSE.has(date) ? 13 : 16;
  return { open: nyWallToUtc(date, 9, 30), close: nyWallToUtc(date, closeH, 0) };
}

export function marketClock(at: Date): MarketClock {
  const date = nyDate(at);
  const td = isTradingDay(date);
  const { open, close } = marketTimes(date);
  const t = at.getTime();
  let session: Session = "closed";
  if (td) {
    if (t >= open.getTime() && t < close.getTime()) session = "open";
    else if (t < open.getTime()) session = nyWallToUtc(date, 4, 0).getTime() <= t ? "pre" : "closed";
    else session = t < nyWallToUtc(date, 20, 0).getTime() ? "after" : "closed";
  }
  let nextDate = td && t < open.getTime() ? date : nextTradingDay(date);
  const nextOpen = marketTimes(nextDate).open;
  const minutes = session === "open" ? Math.round((close.getTime() - t) / 60000) : Math.round((nextOpen.getTime() - t) / 60000);
  return { session, tradingDay: td, date, openUtc: open, closeUtc: close, minutes, nextOpenUtc: nextOpen };
}

export function fmtIst(at: Date): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }).format(at) + " IST";
}
export function fmtNy(at: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: NY, month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: true }).format(at) + " ET";
}
