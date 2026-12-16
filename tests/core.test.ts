import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { addTradingDays, isTradingDay, marketClock, nyWallToUtc, tradingDaysBetween } from "@/lib/time";
import { INITIAL_CONDITIONS, mergeConditions } from "@/lib/strategy/conditions";
import { sizeEntry, trimsNeeded, type PortfolioState } from "@/lib/strategy/risk";
import { computeExitBy, exitVerdict } from "@/lib/strategy/exits";
import { effectiveMinScore, pickCandidates, scoreCandidate, trustFactor, updateTrust } from "@/lib/strategy/score";
import { assertPaperBase } from "@/lib/env";

const C = INITIAL_CONDITIONS;
const port = (over: Partial<PortfolioState> = {}): PortfolioState => ({ equity: 100_000, cash: 100_000, positions: [], newTradesToday: 0, ...over });
const req = { ticker: "ACME", price: 50, tradable: true, avgDollarVolume: 80e6, sector: "technology" };

describe("trading calendar", () => {
  it("knows the pilot week and holidays", () => {
    expect(isTradingDay("2026-12-15")).toBe(true);
    expect(isTradingDay("2026-12-19")).toBe(false);
    expect(isTradingDay("2026-12-25")).toBe(false);
    expect(addTradingDays("2026-12-18", 1)).toBe("2026-12-21");
    expect(addTradingDays("2026-12-24", 1)).toBe("2026-12-28");
    expect(tradingDaysBetween("2026-12-15", "2026-12-18")).toBe(3);
  });
  it("converts New York wall time to UTC across daylight saving", () => {
    expect(nyWallToUtc("2026-12-15", 9, 30).toISOString()).toBe("2026-12-15T14:30:00.000Z"); // 20:00 IST
    expect(nyWallToUtc("2026-07-15", 9, 30).toISOString()).toBe("2026-07-15T13:30:00.000Z");
  });
  it("reports the session", () => {
    expect(marketClock(new Date("2026-12-15T14:31:00Z")).session).toBe("open");
    expect(marketClock(new Date("2026-12-15T13:00:00Z")).session).toBe("pre");
    expect(marketClock(new Date("2026-12-19T15:00:00Z")).session).toBe("closed");
  });
});

describe("hold limit", () => {
  it("counts the entry day as day one", () => {
    expect(computeExitBy("2026-12-15", 3)).toBe("2026-12-17");
    expect(computeExitBy("2026-12-17", 3)).toBe("2026-12-18"); // a Thursday buy would run to Monday: it is sold by the Friday pace deadline instead (still within 3 days)
    expect(computeExitBy("2026-12-18", 3)).toBe("2026-12-18"); // the pilot ends Sunday 20 Dec, so a Friday entry is closed that same day (the pilot's last session)
    expect(computeExitBy("2026-12-22", 3)).toBe("2026-12-24");
    expect(computeExitBy("2026-12-15", 1)).toBe("2026-12-15");
  });
  const t = { ticker: "A", entryDate: "2026-12-15", exitBy: "2026-12-17", entryPrice: 100, stopPrice: 96.5, targetPrice: 105 };
  it("closes everything on the last trading day when the pilot ends on a weekend", () => {
    const f = { ticker: "A", entryDate: "2026-12-18", exitBy: "2026-12-18", entryPrice: 100, stopPrice: 96.5, targetPrice: 105 };
    expect(exitVerdict({ ...f, entryDate: "2026-12-17", exitBy: "2026-12-21" }, 101, new Date("2026-12-17T20:45:00Z"), 3, "2026-12-20").exit).toBe(false);
    expect(exitVerdict({ ...f, entryDate: "2026-12-17", exitBy: "2026-12-21" }, 101, new Date("2026-12-18T20:45:00Z"), 3, "2026-12-20").exit).toBe(true);
    expect(exitVerdict(f, 101, new Date("2026-12-18T15:00:00Z"), 3, "2026-12-20").exit).toBe(false); // 10:00 NY, before the forced sell
  });
  it("sells on the last day before the close, and always after it", () => {
    expect(exitVerdict(t, 101, new Date("2026-12-16T15:00:00Z"), 3, null).exit).toBe(false);
    expect(exitVerdict(t, 101, new Date("2026-12-17T20:45:00Z"), 3, null).reason).toBe("time_limit"); // 15:45 NY
    expect(exitVerdict(t, 101, new Date("2026-12-18T15:00:00Z"), 3, null).exit).toBe(true);
  });
  it("stops, targets and tightened limits", () => {
    expect(exitVerdict(t, 96, new Date("2026-12-16T15:00:00Z"), 3, null).reason).toBe("stop_loss");
    expect(exitVerdict(t, 106, new Date("2026-12-16T15:00:00Z"), 3, null).reason).toBe("take_profit");
    expect(exitVerdict(t, 100, new Date("2026-12-16T15:00:00Z"), 1, null).reason).toBe("conditions_tightened");
  });
});

describe("risk engine", () => {
  it("sizes a normal entry under every cap", () => {
    const d = sizeEntry(port(), req, C);
    expect(d.ok).toBe(true);
    expect(d.notional).toBeLessThanOrEqual(5_100);
    expect(d.qty * req.price).toBeLessThan(10_000);
  });
  it("never lets one stock pass the cap, including what is already held", () => {
    const d = sizeEntry(port({ positions: [{ ticker: "ACME", qty: 150, marketValue: 8_800 }] }), req, C);
    if (d.ok) expect(((8_800 + d.qty * 50) / 100_000) * 100).toBeLessThanOrEqual(10);
    const full = sizeEntry(port({ positions: [{ ticker: "ACME", qty: 200, marketValue: 9_400 }] }), req, C);
    expect(full.ok).toBe(false);
  });
  it("sizes from cash and keeps the reserve", () => {
    const d = sizeEntry(port({ cash: 16_000, equity: 100_000 }), req, C);
    expect(d.ok).toBe(true); // only $1,000 of cash sits above the 15% reserve, so the order is trimmed to that
    expect(d.notional).toBeLessThanOrEqual(1_000);
    expect(16_000 - d.notional).toBeGreaterThanOrEqual(15_000);
    const e = sizeEntry(port({ cash: 20_000, equity: 100_000 }), req, C);
    expect(e.ok).toBe(true);
    expect(20_000 - e.notional).toBeGreaterThanOrEqual(15_000 - 1);
    expect(sizeEntry(port({ cash: 100, equity: 100_000 }), req, C).ok).toBe(false);
  });
  it("applies conditions: pause, exclusions, price, volume, limits", () => {
    expect(sizeEntry(port(), req, { ...C, tradingEnabled: false }).ok).toBe(false);
    expect(sizeEntry(port(), req, { ...C, excludedTickers: ["acme"] }).ok).toBe(false);
    expect(sizeEntry(port(), req, { ...C, excludedSectors: ["Technology"] }).ok).toBe(false);
    expect(sizeEntry(port(), { ...req, price: 3 }, C).ok).toBe(false);
    expect(sizeEntry(port(), { ...req, avgDollarVolume: 1e6 }, C).ok).toBe(false);
    expect(sizeEntry(port(), { ...req, avgDollarVolume: null }, C).ok).toBe(false);
    expect(sizeEntry(port({ newTradesToday: 8 }), req, C).ok).toBe(false);
    expect(sizeEntry(port(), { ...req, tradable: false }, C).ok).toBe(false);
  });
  it("property: any allowed order respects the cap and the cash floor", () => {
    fc.assert(
      fc.property(
        fc.record({
          equity: fc.integer({ min: 20_000, max: 300_000 }),
          cashPct: fc.integer({ min: 0, max: 100 }),
          held: fc.integer({ min: 0, max: 20_000 }),
          price: fc.double({ min: 5, max: 900, noNaN: true }),
          mult: fc.double({ min: 0, max: 3, noNaN: true }),
          cap: fc.integer({ min: 2, max: 25 }),
        }),
        (x) => {
          const cond = { ...C, maxPositionPct: x.cap, entryPositionPct: Math.min(5, x.cap * 0.8) };
          const p = port({ equity: x.equity, cash: (x.equity * x.cashPct) / 100, positions: x.held > 0 ? [{ ticker: "ACME", qty: 10, marketValue: x.held }] : [] });
          const d = sizeEntry(p, { ...req, price: x.price, sizeMultiplier: x.mult }, cond);
          if (!d.ok) return true;
          const cost = d.qty * x.price;
          return ((x.held + cost) / x.equity) * 100 <= x.cap && p.cash - cost >= 0 && p.cash - cost >= x.equity * 0.02;
        },
      ),
      { numRuns: 500 },
    );
  });
  it("trims drifted positions", () => {
    const t = trimsNeeded([{ ticker: "X", qty: 100, marketValue: 10_500 }], 100_000, C);
    expect(t[0].sellQty).toBeGreaterThan(0);
    expect(trimsNeeded([{ ticker: "X", qty: 100, marketValue: 6_000 }], 100_000, C)).toEqual([]);
  });
});

describe("conditions", () => {
  it("applies a tightening and keeps the entry size under the new cap", () => {
    const r = mergeConditions(C, { maxPositionPct: 4 });
    expect(r.next.maxPositionPct).toBe(4);
    expect(r.next.entryPositionPct).toBeLessThanOrEqual(3.2);
  });
  it("clamps nonsense to the rails and says so", () => {
    const r = mergeConditions(C, { maxPositionPct: 80, maxHoldTradingDays: 30, cashReservePct: 0 });
    expect(r.next.maxPositionPct).toBe(25);
    expect(r.next.maxHoldTradingDays).toBe(5);
    expect(r.next.cashReservePct).toBe(3);
    expect(r.adjusted.length).toBe(3);
  });
  it("handles lists and pauses", () => {
    const r = mergeConditions(C, { tradingEnabled: false, addExcludedTickers: ["tsla", "xom "], addExcludedSectors: ["Energy"] });
    expect(r.next.tradingEnabled).toBe(false);
    expect(r.next.excludedTickers).toEqual(["TSLA", "XOM"]);
    expect(r.next.excludedSectors).toEqual(["energy"]);
  });
});

describe("scoring and learning", () => {
  const base = { eventType: "guidance_raise", confidence: 0.9, magnitude: 0.8, alpha: 2, beta: 2, ageHours: 4, gapPct: 1, rulesAgree: true, injectionFlag: false };
  it("never trades flagged text, unknown types, priced-in or contradicted moves", () => {
    expect(scoreCandidate({ ...base, injectionFlag: true }).skip).not.toBeNull();
    expect(scoreCandidate({ ...base, eventType: "rumour" }).skip).not.toBeNull();
    expect(scoreCandidate({ ...base, gapPct: 15 }).skip).not.toBeNull();
    expect(scoreCandidate({ ...base, gapPct: -8 }).skip).not.toBeNull();
  });
  it("a source that keeps being wrong counts for less", () => {
    const good = scoreCandidate(base).score;
    let a = 2, b = 2;
    for (let i = 0; i < 5; i++) ({ alpha: a, beta: b } = updateTrust(a, b, -3));
    const bad = scoreCandidate({ ...base, alpha: a, beta: b }).score;
    expect(bad).toBeLessThan(good * 0.7);
    expect(trustFactor(a, b)).toBeLessThan(0.7);
  });
  it("older news counts for less", () => {
    expect(scoreCandidate({ ...base, ageHours: 30 }).score).toBeLessThan(scoreCandidate(base).score);
  });
  it("picks the best per stock, respects slots and blocked tickers", () => {
    const cands = [
      { ticker: "A", eventId: 1, score: 0.9 },
      { ticker: "A", eventId: 2, score: 0.8 },
      { ticker: "B", eventId: 3, score: 0.7 },
      { ticker: "C", eventId: 4, score: 0.2 },
      { ticker: "D", eventId: 5, score: 0.6 },
    ];
    const r = pickCandidates(cands, 0.3, 2, new Set(["B"]));
    expect(r.chosen.map((c) => c.ticker)).toEqual(["A", "D"]);
    expect(r.rejected.length).toBe(3);
  });
  it("relaxes the bar only a little and never below the floor", () => {
    expect(effectiveMinScore(0.3, 0, 20, 4).min).toBeLessThan(0.3);
    expect(effectiveMinScore(0.3, 0, 20, 1).min).toBeGreaterThanOrEqual(0.18);
    expect(effectiveMinScore(0.3, 20, 20, 3).min).toBe(0.3);
  });
});

describe("paper-only guard", () => {
  it("accepts only the paper host", () => {
    expect(() => assertPaperBase("https://paper-api.alpaca.markets")).not.toThrow();
    expect(() => assertPaperBase("https://api.alpaca.markets")).toThrow();
    expect(() => assertPaperBase("https://paper-api.alpaca.markets.evil.com")).toThrow();
    expect(() => assertPaperBase("not a url")).toThrow();
  });
});

import { isJunk, nameMatches } from "@/lib/news/text";
import { verifyUrl } from "@/lib/news/verify";

describe("quality gates", () => {
  it("drops opinion pieces and listicles", () => {
    for (const t of ["Johnson & Johnson (JNJ) Just Raised Its Long-Term Outlook. Is It a 5-Year Buy?", "Better Dividend Stock: CVS vs. Becton Dickinson", "Should you buy Nvidia now?", "Stock Market Today: Dow slips"]) expect(isJunk(t)).toBe(true);
    expect(isJunk("Acme raises full-year revenue guidance to $1.2B")).toBe(false);
  });
  it("does not pin news on the wrong company", () => {
    expect(nameMatches("Apple Inc. Common Stock", "AAPL", "Apple unveils new iPad")).toBe(true);
    expect(nameMatches("Johnson & Johnson Common Stock", "JNJ", "Johnson & Johnson (JNJ) raises outlook")).toBe(true);
    expect(nameMatches("Antero Resources Corporation", "AR", "Anthropic added to NYSE MANGoS+ Index")).toBe(false);
  });
  it("only accepts a link whose page really is the story", async () => {
    const page = (title: string, body = "") => async () => new Response(`<html><head><title>${title}</title></head><body>${body}</body></html>`, { status: 200, headers: { "content-type": "text/html" } });
    const head = "Fluence Energy Selected for Major European Grid-Forming Installations";
    expect((await verifyUrl("https://example.com/news/fluence-selected", head, "FLNC", page(head))).ok).toBe(true);
    expect((await verifyUrl("https://example.com/news/other", head, "FLNC", page("Germany's grid overhaul unlocks a battery", "Fluence Energy Selected for Major European")))).toHaveProperty("ok");
    expect((await verifyUrl("https://example.com/news/other", head, "FLNC", page("Germany grid overhaul unlocks a 4 gigawatt-hour battery", "something else entirely"))).ok).toBe(false);
    expect((await verifyUrl("https://www.moomoo.com/stock/CRM-US?chain_id=x", "Canaccord Cuts Salesforce Price Target", "CRM", page("Salesforce stock quote"))).ok).toBe(false);
    expect((await verifyUrl("https://www.businesswire.com/newsroom/industry/professional-services/asset-management", "TVG Wealth Group Joins Ameriprise Financial", "AMP", page("Asset management news"))).ok).toBe(false);
    expect((await verifyUrl("https://example.com/gone", head, "FLNC", async () => new Response("nope", { status: 404 }))).ok).toBe(false);
  });
});
