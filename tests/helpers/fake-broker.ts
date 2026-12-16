import type { Account, AssetInfo, Broker, BrokerOrder, Clock, OrderReq, Position, Snapshot } from "@/lib/exec/broker";

/** A small in-memory broker for tests: market orders fill at the current fake price, stops fill when the price is set at or below them. */
export class FakeBroker implements Broker {
  readonly name = "fake";
  cash = 100_000;
  prices: Record<string, number> = {};
  prevClose: Record<string, number> = {};
  volume: Record<string, number> = {};
  untradable = new Set<string>();
  pos: Record<string, { qty: number; avg: number }> = {};
  orders: BrokerOrder[] = [];
  seq = 1;
  failNextSubmit = false;
  open = true;

  setPrice(sym: string, px: number, prev?: number): void {
    this.prices[sym] = px;
    if (prev != null) this.prevClose[sym] = prev;
    if (this.volume[sym] == null) this.volume[sym] = 200e6;
    // trigger resting stops
    for (const o of this.orders) {
      if (o.symbol === sym && o.type === "stop" && ["new", "accepted"].includes(o.status) && px <= (o.raw as { stop: number }).stop) this.fill(o, px);
    }
  }
  equity(): number {
    return this.cash + Object.entries(this.pos).reduce((a, [s, p]) => a + p.qty * (this.prices[s] ?? p.avg), 0);
  }
  private fill(o: BrokerOrder, px: number): void {
    o.status = "filled";
    o.filledQty = o.qty;
    o.filledAvgPrice = px;
    o.filledAt = "2026-12-15T14:40:30.000Z"; // pinned: the tests must not depend on the day they run
    const p = (this.pos[o.symbol] ??= { qty: 0, avg: 0 });
    if (o.side === "buy") {
      p.avg = (p.avg * p.qty + px * o.qty) / (p.qty + o.qty);
      p.qty += o.qty;
      this.cash -= px * o.qty;
    } else {
      p.qty -= o.qty;
      this.cash += px * o.qty;
      if (p.qty <= 1e-9) delete this.pos[o.symbol];
    }
  }
  async account(): Promise<Account> {
    return { equity: this.equity(), cash: this.cash, buyingPower: this.cash * 2, lastEquity: 100_000, status: "ACTIVE", tradingBlocked: false };
  }
  async positions(): Promise<Position[]> {
    return Object.entries(this.pos).map(([symbol, p]) => ({ symbol, qty: p.qty, marketValue: p.qty * (this.prices[symbol] ?? p.avg), avgEntry: p.avg, currentPrice: this.prices[symbol] ?? p.avg, unrealizedPl: p.qty * ((this.prices[symbol] ?? p.avg) - p.avg) }));
  }
  async clock(): Promise<Clock> {
    return { isOpen: this.open, timestamp: new Date().toISOString(), nextOpen: new Date().toISOString(), nextClose: new Date().toISOString() };
  }
  async asset(symbol: string): Promise<AssetInfo | null> {
    return { symbol, tradable: !this.untradable.has(symbol), status: "active", exchange: "NASDAQ", name: symbol };
  }
  async snapshots(symbols: string[]): Promise<Record<string, Snapshot>> {
    const out: Record<string, Snapshot> = {};
    for (const s of symbols) if (this.prices[s] != null) out[s] = { symbol: s, price: this.prices[s], prevClose: this.prevClose[s] ?? this.prices[s], bid: this.prices[s] - 0.01, ask: this.prices[s] + 0.01, dayVolume: 1e6 };
    return out;
  }
  async avgDollarVolume(symbols: string[]): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const s of symbols) if (this.volume[s] != null) out[s] = this.volume[s];
    return out;
  }
  async submitOrder(o: OrderReq): Promise<BrokerOrder> {
    if (this.failNextSubmit) {
      this.failNextSubmit = false;
      throw new Error("Alpaca POST /v2/orders failed: HTTP 422 insufficient buying power");
    }
    if (this.orders.some((x) => x.clientOrderId === o.clientOrderId)) throw new Error("Alpaca POST /v2/orders failed: HTTP 422 client_order_id must be unique");
    const px = this.prices[o.symbol];
    const ord: BrokerOrder = { id: `ord-${this.seq++}`, clientOrderId: o.clientOrderId, symbol: o.symbol, side: o.side, qty: o.qty, filledQty: 0, filledAvgPrice: null, type: o.type, tif: o.timeInForce, status: "accepted", submittedAt: "2026-12-15T14:40:00.000Z", filledAt: null, raw: { stop: o.stopPrice } };
    this.orders.push(ord);
    if (o.type === "market") {
      if (o.side === "buy" && px * o.qty > this.cash) {
        ord.status = "rejected";
      } else if (o.side === "sell" && (this.pos[o.symbol]?.qty ?? 0) < o.qty) {
        ord.status = "rejected";
      } else this.fill(ord, px);
    }
    return { ...ord };
  }
  async getOrder(id: string): Promise<BrokerOrder | null> {
    const o = this.orders.find((x) => x.id === id);
    return o ? { ...o } : null;
  }
  async getOrderByClientId(clientOrderId: string): Promise<BrokerOrder | null> {
    const o = this.orders.find((x) => x.clientOrderId === clientOrderId);
    return o ? { ...o } : null;
  }
  async listOrders(opts: { status: "open" | "closed" | "all" } = { status: "all" }): Promise<BrokerOrder[]> {
    const isOpen = (o: BrokerOrder): boolean => ["new", "accepted", "partially_filled", "pending_new", "held"].includes(o.status);
    return this.orders.filter((o) => opts.status === "all" || (opts.status === "open" ? isOpen(o) : !isOpen(o))).map((o) => ({ ...o }));
  }
  async cancelOrder(id: string): Promise<void> {
    const o = this.orders.find((x) => x.id === id);
    if (o && ["new", "accepted"].includes(o.status)) o.status = "canceled";
  }
}
