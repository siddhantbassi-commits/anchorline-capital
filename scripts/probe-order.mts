// Supervised test of the order path on the PAPER account: place a 1-share buy limit far below the market, read it back, cancel it.
// It cannot fill. Run only with the user's approval.
import fs from "node:fs";

const WANT = ["ALPACA_KEY_ID", "ALPACA_SECRET_KEY"];
for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const i = line.indexOf("=");
  if (i > 0 && !line.startsWith("#")) {
    const k = line.slice(0, i);
    if (WANT.includes(k)) process.env[k] = line.slice(i + 1).trim().replace(/^"|"$/g, "");
  }
}
const { AlpacaBroker } = await import("../src/lib/exec/broker");
const b = new AlpacaBroker();
const show = (label: string, o: unknown): void => console.log(label, JSON.stringify(o).slice(0, 300));

const before = await b.listOrders({ status: "open" });
show("open orders before:", before.length);
const o = await b.submitOrder({ symbol: "SPY", side: "buy", qty: 1, type: "limit", limitPrice: 300, timeInForce: "day", clientOrderId: `al-test-${Date.now()}` });
show("submitted:", { id: o.id, status: o.status, type: o.type, tif: o.tif, qty: o.qty });
const got = await b.getOrder(o.id);
show("read back:", { status: got?.status, filledQty: got?.filledQty });
await b.cancelOrder(o.id);
await new Promise((r) => setTimeout(r, 1500));
const after = await b.getOrder(o.id);
show("after cancel:", { status: after?.status });
show("open orders after:", (await b.listOrders({ status: "open" })).length);
show("positions:", (await b.positions()).length);
