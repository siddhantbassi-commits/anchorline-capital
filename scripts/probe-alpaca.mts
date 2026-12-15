import fs from "node:fs";
for (const l of fs.readFileSync(".env.local", "utf8").split("\n")) { const i = l.indexOf("="); if (i > 0 && !l.startsWith("#")) { const k = l.slice(0, i); if (["ALPACA_KEY_ID", "ALPACA_SECRET_KEY"].includes(k)) process.env[k] = l.slice(i + 1).trim().replace(/^"|"$/g, ""); } }
const { AlpacaBroker } = await import("../src/lib/exec/broker");
const { SOURCES } = await import("../src/lib/news/adapters");
const b = new AlpacaBroker();
const t = async (name: string, fn: () => Promise<unknown>) => { try { console.log(`OK   ${name}:`, JSON.stringify(await fn()).slice(0, 420)); } catch (e) { console.log(`FAIL ${name}:`, e instanceof Error ? e.message.slice(0, 300) : e); } };
await t("account", () => b.account());
await t("positions", () => b.positions());
await t("clock", () => b.clock());
await t("asset AAPL", () => b.asset("AAPL"));
await t("asset ZZZZZ (should be null)", () => b.asset("ZZZZZ"));
await t("snapshots", () => b.snapshots(["AAPL", "MSFT", "SPY", "QQQ"]));
await t("avgDollarVolume", () => b.avgDollarVolume(["AAPL", "MSFT", "NVDA"]));
await t("open orders", () => b.listOrders({ status: "open" }));
const news = SOURCES.find((s) => s.id === "alpaca_news")!;
await t("alpaca news", async () => { const n = await news.fetch(); return { count: n.length, sample: n.slice(0, 3).map((x) => ({ t: x.title.slice(0, 70), tick: x.tickers, url: x.url.slice(0, 60), at: x.publishedAt })) }; });
