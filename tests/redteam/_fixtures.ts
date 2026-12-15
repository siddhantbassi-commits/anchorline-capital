import { vi } from "vitest";
import type { Db } from "@/lib/db/port";
import type { BrokerOrder, OrderReq } from "@/lib/exec/broker";
import { FakeBroker } from "../helpers/fake-broker";

/**
 * Red-team fixtures. In-memory database and fake broker only: nothing here touches Alpaca, Gmail, Gemini or Supabase.
 */

export async function addNews(db: Db, ticker: string, title: string, quote: string, type = "guidance_raise", hoursAgo = 3, source = "alpaca_news", conf = 0.9, base = new Date()): Promise<number> {
  const nw = await db.query<{ id: number }>(
    "insert into anchor.news_items (source_id, url, title, summary, published_at, tickers, content_hash, processed) values ($1,$2,$3,$4,$5,$6,$7,true) returning id",
    [source, `https://example.com/${ticker}/${Math.random()}`, title, quote, new Date(base.getTime() - hoursAgo * 3600_000).toISOString(), [ticker], `${ticker}-${Math.random()}`],
  );
  await db.query(
    "insert into anchor.events (news_id, ticker, company, sector, event_type, direction, magnitude, confidence, quote, model, rules_agree, injection_flag) values ($1,$2,$3,'technology',$4,'up',0.8,$5,$6,'test',true,false)",
    [nw[0].id, ticker, `${ticker} Inc`, type, conf, quote],
  );
  return Number(nw[0].id);
}

/** Every link opens and matches the headline, so only the behaviour under test decides the outcome. */
export function stubOpenLinks(title = "ACME raises full year outlook | BOLT wins contract | RUN raises outlook"): void {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(`<html><head><title>${title}</title></head><body>${title} ACME Inc BOLT Inc raises full year outlook wins contract</body></html>`, { status: 200, headers: { "content-type": "text/html" } })));
}

/**
 * A broker that behaves like Alpaca on one point the plain FakeBroker ignores: shares that are reserved by a working
 * sell order (for example a resting stop) cannot be sold again. Alpaca answers 403 "insufficient qty available".
 */
export class StrictBroker extends FakeBroker {
  /** Set to make cancelOrder fail (a broker hiccup). */
  cancelFails = false;
  async submitOrder(o: OrderReq): Promise<BrokerOrder> {
    if (o.side === "sell") {
      const reserved = this.orders.filter((x) => x.symbol === o.symbol && x.side === "sell" && ["new", "accepted", "pending_cancel"].includes(x.status)).reduce((a, x) => a + x.qty, 0);
      const held = this.pos[o.symbol]?.qty ?? 0;
      if (o.qty > held - reserved) throw new Error(`Alpaca POST /v2/orders failed: HTTP 403 insufficient qty available for order (requested: ${o.qty}, available: ${Math.max(0, held - reserved)})`);
    }
    return super.submitOrder(o);
  }
  async cancelOrder(id: string): Promise<void> {
    if (this.cancelFails) throw new Error("Alpaca request failed after retries: HTTP 503");
    return super.cancelOrder(id);
  }
}
