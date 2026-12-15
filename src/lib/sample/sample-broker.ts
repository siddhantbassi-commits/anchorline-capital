/**
 * DEVELOPMENT ONLY. A read-only broker with drifting fake prices, so the dashboards can be seen before real trading exists.
 * It never places orders and never makes a network call. Only reachable when isSampleMode() is true.
 */
import type { Account, AssetInfo, Broker, BrokerOrder, Clock, OrderReq, Position, Snapshot } from "../exec/broker";
import { marketClock } from "../time";
import { isSampleMode, sampleCash, sampleLastEquity, SAMPLE_OPEN } from "./seed";

const INDEX_BASE: Record<string, { base: number; prev: number }> = {
  SPY: { base: 612.4, prev: 610.9 },
  QQQ: { base: 541.2, prev: 538.85 },
};

class SampleBroker implements Broker {
  readonly name = "sample";
  private px = new Map<string, number>();
  private base = new Map<string, number>();
  private prev = new Map<string, number>();
  private lastStep = 0;

  constructor() {
    for (const o of SAMPLE_OPEN) {
      this.px.set(o.ticker, o.base);
      this.base.set(o.ticker, o.base);
      this.prev.set(o.ticker, o.prevClose);
    }
    for (const [s, v] of Object.entries(INDEX_BASE)) {
      this.px.set(s, v.base);
      this.base.set(s, v.base);
      this.prev.set(s, v.prev);
    }
  }

  /** A gentle mean-reverting random walk, at most one step every 1.5 seconds however many calls arrive. */
  private step(): void {
    const t = Date.now();
    if (t - this.lastStep < 1500) return;
    this.lastStep = t;
    for (const [s, p] of this.px) {
      const b = this.base.get(s) as number;
      const next = p * (1 + (Math.random() - 0.5) * 0.0036) + (b - p) * 0.015;
      this.px.set(s, Math.round(next * 100) / 100);
    }
  }

  async account(): Promise<Account> {
    this.step();
    const cash = sampleCash();
    const equity = cash + SAMPLE_OPEN.reduce((a, o) => a + (this.px.get(o.ticker) as number) * o.qty, 0);
    return { equity, cash, buyingPower: cash, lastEquity: sampleLastEquity(), status: "ACTIVE", tradingBlocked: false };
  }
  async positions(): Promise<Position[]> {
    this.step();
    return SAMPLE_OPEN.map((o) => {
      const price = this.px.get(o.ticker) as number;
      return { symbol: o.ticker, qty: o.qty, marketValue: price * o.qty, avgEntry: o.entry, currentPrice: price, unrealizedPl: (price - o.entry) * o.qty };
    });
  }
  async clock(): Promise<Clock> {
    const c = marketClock(new Date());
    return { isOpen: c.session === "open", timestamp: new Date().toISOString(), nextOpen: c.nextOpenUtc.toISOString(), nextClose: c.closeUtc.toISOString() };
  }
  async asset(symbol: string): Promise<AssetInfo | null> {
    return { symbol, tradable: true, status: "active", exchange: "SAMPLE", name: symbol };
  }
  async snapshots(symbols: string[]): Promise<Record<string, Snapshot>> {
    this.step();
    const out: Record<string, Snapshot> = {};
    for (const s of symbols) {
      const price = this.px.get(s);
      if (price == null) continue;
      out[s] = { symbol: s, price, prevClose: this.prev.get(s) ?? null, bid: price - 0.01, ask: price + 0.01, dayVolume: 1_000_000 };
    }
    return out;
  }
  async avgDollarVolume(symbols: string[]): Promise<Record<string, number>> {
    return Object.fromEntries(symbols.map((s) => [s, 1e9]));
  }
  async submitOrder(_o: OrderReq): Promise<BrokerOrder> {
    throw new Error("The sample broker is read-only: it never places orders.");
  }
  async getOrderByClientId(): Promise<BrokerOrder | null> {
    return null;
  }
  async getOrder(): Promise<BrokerOrder | null> {
    return null;
  }
  async listOrders(): Promise<BrokerOrder[]> {
    return [];
  }
  async cancelOrder(): Promise<void> {}
}

const g = globalThis as unknown as { __anchorSampleBroker?: SampleBroker };

/** The sample broker when (and only when) sample mode is on, otherwise null. */
export function sampleBrokerIfEnabled(): Broker | null {
  if (!isSampleMode()) return null;
  return (g.__anchorSampleBroker ??= new SampleBroker());
}
