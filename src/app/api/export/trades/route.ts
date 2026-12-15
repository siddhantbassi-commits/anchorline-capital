import { getReadyDb } from "@/lib/runtime";
import { getTrades } from "@/lib/views";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** A cell that starts with = + - @ or a tab/return would be run as a formula by a spreadsheet; headlines come from the internet, so they are defused. */
export const csvCell = (v: unknown): string => {
  let s = v == null ? "" : String(v);
  // Plain numbers (including negative ones) stay numbers; only text that could run as a formula is defused.
  if (typeof v !== "number" && !/^-?\d+(?:\.\d+)?$/.test(s) && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const COLUMNS: [string, (t: Awaited<ReturnType<typeof getTrades>>[number]) => unknown][] = [
  ["trade_id", (t) => t.id],
  ["ticker", (t) => t.ticker],
  ["company", (t) => t.company],
  ["status", (t) => t.status],
  ["shares", (t) => t.qty],
  ["bought_at_utc", (t) => t.entryAt],
  ["buy_price", (t) => t.entryPrice],
  ["must_sell_by", (t) => t.exitBy],
  ["sold_at_utc", (t) => t.exitAt],
  ["sell_price", (t) => t.exitPrice],
  ["sell_reason", (t) => t.exitReason],
  ["profit_loss_usd", (t) => t.pnl],
  ["return_pct", (t) => t.returnPct],
  ["kind_of_news", (t) => t.eventType],
  ["source", (t) => t.sourceName],
  ["score", (t) => t.score],
  ["reason", (t) => t.reason],
  ["news_headline", (t) => t.newsTitle],
  ["news_link", (t) => t.newsUrl],
  ["link_check_http_status", (t) => t.linkCheck?.status],
  ["link_check_note", (t) => t.linkCheck?.note],
  ["alpaca_buy_order_id", (t) => t.entryOrderId],
  ["alpaca_stop_order_id", (t) => t.protectiveOrderId],
  ["alpaca_sell_order_id", (t) => t.exitOrderId],
  ["note", (t) => t.note],
];

export async function GET(): Promise<Response> {
  try {
    const trades = (await getTrades(await getReadyDb(), 1000)).slice().sort((a, b) => a.id - b.id);
    const lines = [COLUMNS.map(([h]) => h).join(","), ...trades.map((t) => COLUMNS.map(([, f]) => csvCell(f(t))).join(","))];
    return new Response(`﻿${lines.join("\r\n")}\r\n`, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="anchorline-trades.csv"', "cache-control": "no-store" },
    });
  } catch {
    return new Response("The records are not available right now.", { status: 503, headers: { "cache-control": "no-store" } });
  }
}
