import { assertPaperBase, getEnv } from "../env";
import { nyDate } from "../time";

/**
 * The broker port. The real implementation talks only to Alpaca's PAPER trading host (checked on every call).
 * Tests use a fake with the same shape. Alpaca's own records are the source of truth for cash, positions and fills.
 */

export interface Account {
  equity: number;
  cash: number;
  buyingPower: number;
  lastEquity: number;
  status: string;
  tradingBlocked: boolean;
}
export interface Position {
  symbol: string;
  qty: number;
  marketValue: number;
  avgEntry: number;
  currentPrice: number;
  unrealizedPl: number;
}
export interface Clock {
  isOpen: boolean;
  timestamp: string;
  nextOpen: string;
  nextClose: string;
}
export interface AssetInfo {
  symbol: string;
  tradable: boolean;
  status: string;
  exchange: string;
  name: string;
}
export interface Snapshot {
  symbol: string;
  price: number | null;
  prevClose: number | null;
  bid: number | null;
  ask: number | null;
  dayVolume: number | null;
}
export interface OrderReq {
  symbol: string;
  side: "buy" | "sell";
  qty: number;
  type: "market" | "stop" | "limit";
  timeInForce: "day" | "gtc";
  stopPrice?: number;
  limitPrice?: number;
  clientOrderId: string;
}
export interface BrokerOrder {
  id: string;
  clientOrderId: string;
  symbol: string;
  side: string;
  qty: number;
  filledQty: number;
  filledAvgPrice: number | null;
  type: string;
  tif: string;
  status: string;
  submittedAt: string | null;
  filledAt: string | null;
  raw?: unknown;
}

export interface Broker {
  readonly name: string;
  account(): Promise<Account>;
  positions(): Promise<Position[]>;
  clock(): Promise<Clock>;
  asset(symbol: string): Promise<AssetInfo | null>;
  snapshots(symbols: string[]): Promise<Record<string, Snapshot>>;
  /** Average daily dollar volume over about 20 trading days. */
  avgDollarVolume(symbols: string[]): Promise<Record<string, number>>;
  submitOrder(o: OrderReq): Promise<BrokerOrder>;
  getOrder(id: string): Promise<BrokerOrder | null>;
  /** Finds an order we already sent by the id we gave it (so a retry never double-buys). */
  getOrderByClientId(clientOrderId: string): Promise<BrokerOrder | null>;
  listOrders(opts: { status: "open" | "closed" | "all"; afterIso?: string; limit?: number }): Promise<BrokerOrder[]>;
  cancelOrder(id: string): Promise<void>;
}

const num = (v: unknown): number => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const numOrNull = (v: unknown): number | null => (v == null || v === "" ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

interface RawOrder {
  id: string;
  client_order_id: string;
  symbol: string;
  side: string;
  qty: string | null;
  filled_qty: string | null;
  filled_avg_price: string | null;
  type: string;
  order_type?: string;
  time_in_force: string;
  status: string;
  submitted_at: string | null;
  filled_at: string | null;
}
const mapOrder = (o: RawOrder): BrokerOrder => ({
  id: o.id,
  clientOrderId: o.client_order_id,
  symbol: o.symbol,
  side: o.side,
  qty: num(o.qty),
  filledQty: num(o.filled_qty),
  filledAvgPrice: numOrNull(o.filled_avg_price),
  type: o.type ?? o.order_type ?? "",
  tif: o.time_in_force,
  status: o.status,
  submittedAt: o.submitted_at,
  filledAt: o.filled_at,
  raw: o,
});

export class AlpacaBroker implements Broker {
  readonly name = "alpaca-paper";
  private base: string;
  private data: string;
  private headers: Record<string, string>;
  constructor(env = getEnv(), private fetchImpl: typeof fetch = fetch) {
    assertPaperBase(env.alpacaBase);
    if (!env.alpacaKeyId || !env.alpacaSecret) throw new Error("Alpaca paper keys are not configured (ALPACA_KEY_ID, ALPACA_SECRET_KEY).");
    this.base = env.alpacaBase;
    this.data = env.alpacaDataBase;
    this.headers = { "APCA-API-KEY-ID": env.alpacaKeyId, "APCA-API-SECRET-KEY": env.alpacaSecret, "content-type": "application/json", accept: "application/json" };
  }

  private async req<T>(root: "trade" | "data", path: string, init: { method?: string; body?: unknown; allow404?: boolean } = {}): Promise<T | null> {
    const base = root === "trade" ? this.base : this.data;
    if (root === "trade") assertPaperBase(this.base);
    let lastErr = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await this.fetchImpl(`${base}${path}`, { method: init.method ?? "GET", headers: this.headers, body: init.body === undefined ? undefined : JSON.stringify(init.body), signal: AbortSignal.timeout(20_000) });
        if (r.status === 404 && init.allow404) return null;
        if (r.status === 204) return null as T;
        if (r.status === 429 || r.status >= 500) {
          lastErr = `HTTP ${r.status}`;
          await new Promise((res) => setTimeout(res, 700 * (attempt + 1)));
          continue;
        }
        const text = await r.text();
        if (!r.ok) throw new Error(`Alpaca ${init.method ?? "GET"} ${path.split("?")[0]} failed: HTTP ${r.status} ${text.slice(0, 240)}`);
        return (text ? JSON.parse(text) : null) as T;
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("Alpaca ")) throw e;
        lastErr = e instanceof Error ? e.message : String(e);
        await new Promise((res) => setTimeout(res, 500 * (attempt + 1)));
      }
    }
    throw new Error(`Alpaca request failed after retries: ${lastErr}`);
  }

  async account(): Promise<Account> {
    const a = (await this.req<Record<string, string | boolean>>("trade", "/v2/account"))!;
    return { equity: num(a.equity), cash: num(a.cash), buyingPower: num(a.buying_power), lastEquity: num(a.last_equity), status: String(a.status), tradingBlocked: Boolean(a.trading_blocked) || Boolean(a.account_blocked) };
  }
  async positions(): Promise<Position[]> {
    const p = (await this.req<Record<string, string>[]>("trade", "/v2/positions")) ?? [];
    return p.map((x) => ({ symbol: x.symbol, qty: num(x.qty), marketValue: num(x.market_value), avgEntry: num(x.avg_entry_price), currentPrice: num(x.current_price), unrealizedPl: num(x.unrealized_pl) }));
  }
  async clock(): Promise<Clock> {
    const c = (await this.req<Record<string, string | boolean>>("trade", "/v2/clock"))!;
    return { isOpen: Boolean(c.is_open), timestamp: String(c.timestamp), nextOpen: String(c.next_open), nextClose: String(c.next_close) };
  }
  async asset(symbol: string): Promise<AssetInfo | null> {
    const a = await this.req<Record<string, string | boolean>>("trade", `/v2/assets/${encodeURIComponent(symbol)}`, { allow404: true });
    if (!a) return null;
    return { symbol: String(a.symbol), tradable: Boolean(a.tradable), status: String(a.status), exchange: String(a.exchange), name: String(a.name ?? "") };
  }
  async snapshots(symbols: string[]): Promise<Record<string, Snapshot>> {
    const out: Record<string, Snapshot> = {};
    for (let i = 0; i < symbols.length; i += 100) {
      const chunk = symbols.slice(i, i + 100);
      const j = await this.req<Record<string, unknown>>("data", `/v2/stocks/snapshots?symbols=${encodeURIComponent(chunk.join(","))}&feed=iex`);
      const body = (j && typeof j === "object" && "snapshots" in j ? (j as { snapshots: Record<string, unknown> }).snapshots : j) ?? {};
      for (const [sym, v] of Object.entries(body)) {
        const s = v as { latestTrade?: { p?: number }; latestQuote?: { ap?: number; bp?: number }; dailyBar?: { c?: number; v?: number; t?: string }; prevDailyBar?: { c?: number }; minuteBar?: { c?: number } };
        const price = numOrNull(s.latestTrade?.p) ?? numOrNull(s.minuteBar?.c) ?? numOrNull(s.dailyBar?.c);
        out[sym] = { symbol: sym, price, // Before today's session has traded, "dailyBar" is still the last completed day, so that day's close is the reference; once today has a bar, the previous one is.
          prevClose: s.dailyBar?.t && s.dailyBar.t.slice(0, 10) < nyDate(new Date()) ? numOrNull(s.dailyBar.c) : numOrNull(s.prevDailyBar?.c), bid: numOrNull(s.latestQuote?.bp), ask: numOrNull(s.latestQuote?.ap), dayVolume: numOrNull(s.dailyBar?.v) };
      }
    }
    return out;
  }
  async avgDollarVolume(symbols: string[]): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    const start = new Date(Date.now() - 40 * 86400_000).toISOString().slice(0, 10);
    // 30 symbols x about 27 trading days stays under the 1000-bar page limit, so no symbol is silently cut off the end.
    for (let i = 0; i < symbols.length; i += 30) {
      const chunk = symbols.slice(i, i + 30);
      for (const feed of ["sip", "iex"]) {
        try {
          const j = await this.req<{ bars?: Record<string, { c: number; v: number }[]> }>("data", `/v2/stocks/bars?symbols=${encodeURIComponent(chunk.join(","))}&timeframe=1Day&start=${start}&limit=1000&adjustment=raw&feed=${feed}`);
          for (const [sym, bars] of Object.entries(j?.bars ?? {})) {
            const last = bars.slice(-20);
            if (!last.length) continue;
            const avg = last.reduce((a, b) => a + b.c * b.v, 0) / last.length;
            // IEX carries only a few percent of all US volume; scale it up so the liquidity test is not wildly too strict.
            out[sym] = feed === "iex" ? avg * 25 : avg;
          }
          break;
        } catch (e) {
          if (feed === "iex") throw e;
        }
      }
    }
    return out;
  }
  async submitOrder(o: OrderReq): Promise<BrokerOrder> {
    if (getEnv().tradingMode === "dry-run") throw new Error("TRADING_MODE is dry-run: no order was sent.");
    const body: Record<string, unknown> = { symbol: o.symbol, qty: String(o.qty), side: o.side, type: o.type, time_in_force: o.timeInForce, client_order_id: o.clientOrderId };
    if (o.stopPrice != null) body.stop_price = o.stopPrice.toFixed(2);
    if (o.limitPrice != null) body.limit_price = o.limitPrice.toFixed(2);
    const r = (await this.req<RawOrder>("trade", "/v2/orders", { method: "POST", body }))!;
    return mapOrder(r);
  }
  async getOrder(id: string): Promise<BrokerOrder | null> {
    const r = await this.req<RawOrder>("trade", `/v2/orders/${encodeURIComponent(id)}`, { allow404: true });
    return r ? mapOrder(r) : null;
  }
  async getOrderByClientId(clientOrderId: string): Promise<BrokerOrder | null> {
    const r = await this.req<RawOrder>("trade", `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}`, { allow404: true });
    return r ? mapOrder(r) : null;
  }
  async listOrders(opts: { status: "open" | "closed" | "all"; afterIso?: string; limit?: number }): Promise<BrokerOrder[]> {
    const qs = `status=${opts.status}&limit=${opts.limit ?? 200}&direction=desc${opts.afterIso ? `&after=${encodeURIComponent(opts.afterIso)}` : ""}`;
    const r = (await this.req<RawOrder[]>("trade", `/v2/orders?${qs}`)) ?? [];
    return r.map(mapOrder);
  }
  async cancelOrder(id: string): Promise<void> {
    await this.req("trade", `/v2/orders/${encodeURIComponent(id)}`, { method: "DELETE", allow404: true });
  }
}

let cached: Broker | null = null;
let override: Broker | null = null;
export function setBrokerForTests(b: Broker | null): void {
  override = b;
}
export function getBroker(): Broker {
  if (override) return override;
  if (process.env.SAMPLE_DATA === "1") {
    // Development sample data only (the module re-checks: not production, not Vercel, no DATABASE_URL).
    const sample = (require("../sample/sample-broker") as typeof import("../sample/sample-broker")).sampleBrokerIfEnabled();
    if (sample) return sample;
  }
  if (!cached) cached = new AlpacaBroker();
  return cached;
}
