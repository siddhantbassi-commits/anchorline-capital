import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMigratedPglite } from "@/lib/db";
import type { Db } from "@/lib/db/port";
import { seed, currentConditions, kvGet } from "@/lib/store";
import { handleInbound } from "@/lib/mail/inbound";
import { MailReading } from "@/lib/ai/mailread";
import type { InboundMail } from "@/lib/mail/transport";
import { canonSector, sectorBlocked } from "@/lib/strategy/sectors";
import { exitVerdict } from "@/lib/strategy/exits";
import { headlineConflict } from "@/lib/strategy/plan";
import { monitor, executePlan, tradesByStatus } from "@/lib/exec/trading";
import { FakeBroker } from "./helpers/fake-broker";

process.env.SMTP_USER = "pilot@example.org";
process.env.SMTP_APP_PASSWORD = "x";
process.env.MAIL_MODE = "sandbox";
process.env.AUTHORIZED_SENDER = "squad_1@pg27.mesaschool.co";
process.env.REPORT_TO = "squad_1@pg27.mesaschool.co";

let db: Db;
let uid = 5000;
const mail = (over: Partial<InboundMail> = {}): InboundMail => ({ uid: uid++, messageId: `<e${uid}@x>`, inReplyTo: null, from: "squad_1@pg27.mesaschool.co", fromName: "Karthik", to: "pilot@example.org", subject: "Change of conditions", text: "x", date: new Date("2026-12-15T12:00:00Z"), autoSubmitted: false, authResults: null, ...over });
const reading = (r: Record<string, unknown>) => async () => MailReading.parse({ intent: "conditions_change", claimed_author: "karthik", changes: {}, forbidden_requests: [], summary: "test", ...r });
const send = (at: string, changes: Record<string, unknown>, extra: Record<string, unknown> = {}) => handleInbound(db, mail({ text: "x" }), { read: reading({ changes, ...extra }), now: new Date(at) });
const at = async (iso: string) => (await currentConditions(db, new Date(iso))).params;

beforeEach(async () => {
  db = await createMigratedPglite();
  await seed(db);
});

describe("sequences of dated and retracting emails", () => {
  it("A: 'keep 10%' after 'from Thursday 5%' cancels the waiting 5%", async () => {
    await send("2026-12-15T12:00:00Z", { maxPositionPct: 5 }, { effective_date: "2026-12-17" });
    const r = await send("2026-12-15T13:00:00Z", { maxPositionPct: 10 });
    expect(r.status).toBe("applied");
    expect((await at("2026-12-17T15:00:00Z")).maxPositionPct).toBe(10);
    const reply = (await db.query<{ body: string }>("select body from anchor.emails where direction = 'out' order by id desc limit 1"))[0].body;
    expect(reply).toMatch(/scheduled to start on 2026-12-17 was updated/);
    expect(reply).not.toMatch(/already in force and nothing scheduled differs/);
  });
  it("B: dated out of order, both survive", async () => {
    await send("2026-12-15T12:00:00Z", { maxPositionPct: 5 }, { effective_date: "2026-12-18" });
    await send("2026-12-15T12:30:00Z", { addExcludedSectors: ["energy"] }, { effective_date: "2026-12-17" });
    const thu = await at("2026-12-17T15:00:00Z");
    expect(thu.excludedSectors).toContain("energy");
    expect(thu.maxPositionPct).toBe(10);
    const fri = await at("2026-12-18T15:00:00Z");
    expect(fri.maxPositionPct).toBe(5);
    expect(fri.excludedSectors).toContain("energy");
  });
  it("C: an immediate cap overrides the waiting cap but keeps its other settings", async () => {
    await send("2026-12-15T12:00:00Z", { maxPositionPct: 5, addExcludedSectors: ["energy"] }, { effective_date: "2026-12-17" });
    await send("2026-12-15T13:00:00Z", { maxPositionPct: 8 });
    const thu = await at("2026-12-17T15:00:00Z");
    expect(thu.maxPositionPct).toBe(8);
    expect(thu.excludedSectors).toContain("energy");
  });
  it("D: 'resume' cancels a waiting pause", async () => {
    await send("2026-12-15T12:00:00Z", { tradingEnabled: false }, { effective_date: "2026-12-16" });
    expect((await at("2026-12-16T15:00:00Z")).tradingEnabled).toBe(false);
    await send("2026-12-15T13:00:00Z", { tradingEnabled: true });
    expect((await at("2026-12-16T15:00:00Z")).tradingEnabled).toBe(true);
  });
  it("a dated sell-everything waits for its date", async () => {
    await send("2026-12-15T12:00:00Z", {}, { liquidate: { all: true, tickers: [] }, effective_date: "2026-12-18", intent: "liquidate" });
    const flag = await kvGet<{ notBefore: string | null }>(db, "liquidate");
    expect(flag?.notBefore).toMatch(/^2026-12-18T14:30/);
  });
  it("a retried email whose change was already saved is not applied twice", async () => {
    const m = mail({ text: "Halve the cap." });
    await db.query("insert into anchor.emails (direction, kind, message_id, from_addr, to_addr, subject, body, ts, status) values ('in','inbound',$1,$2,'x','s','b',now(),'new')", [m.messageId, m.from]);
    const id = (await db.query<{ id: number }>("select id from anchor.emails"))[0].id;
    await db.query("insert into anchor.conditions (version, effective_from, params, summary, source, email_id) select 2, now(), params, 'x', 'email', $1 from anchor.conditions where version = 1", [id]);
    const r = await handleInbound(db, m, { read: reading({ changes: { maxPositionPct: 2 } }), now: new Date("2026-12-15T12:10:00Z") });
    expect(r.note).toBe("already applied");
    expect((await db.query("select 1 from anchor.conditions")).length).toBe(2);
  });
});

describe("sectors", () => {
  it.each([
    ["pharma", "healthcare"], ["biotech", "healthcare"], ["oil", "energy"], ["banks", "financials"], ["semiconductors", "technology"],
    ["airlines", "industrials"], ["retail", "consumer"], ["health care", "healthcare"], ["real-estate", "real estate"], ["oil & gas", "energy"], ["consumer discretionary", "consumer"],
  ])("%s means %s", (word, canon) => {
    expect(canonSector(word)).toBe(canon);
    expect(sectorBlocked(canon, [word]).blocked).toBe(true);
    expect(sectorBlocked(word, [canon]).blocked).toBe(true);
  });
  it("does not block other sectors, and treats an unknown sector as blocked while one is avoided", () => {
    expect(sectorBlocked("technology", ["energy"]).blocked).toBe(false);
    expect(sectorBlocked(null, ["energy"])).toEqual({ blocked: true, unknown: true });
    expect(sectorBlocked(null, [])).toEqual({ blocked: false, unknown: false });
  });
  it("an email 'avoid pharma' is stored as healthcare and says so", async () => {
    await send("2026-12-15T12:00:00Z", { addExcludedSectors: ["pharma"] });
    expect((await at("2026-12-15T13:00:00Z")).excludedSectors).toEqual(["healthcare"]);
    const reply = (await db.query<{ body: string }>("select body from anchor.emails where direction = 'out'"))[0].body;
    expect(reply).toMatch(/healthcare stocks \(this covers what you called "pharma"\)/);
  });
});

describe("exits and stops", () => {
  it("a half day is forced out at 12:40 New York, not 15:40", () => {
    const t = { ticker: "A", entryDate: "2026-12-22", exitBy: "2026-12-24", entryPrice: 10, stopPrice: 9, targetPrice: 12 };
    expect(exitVerdict(t, 10, new Date("2026-12-24T17:39:00Z"), 3, null).exit).toBe(false); // 12:39 NY
    expect(exitVerdict(t, 10, new Date("2026-12-24T17:41:00Z"), 3, null).exit).toBe(true); // 12:41 NY
  });
  it("a price outage does not stop the time-limit sell", async () => {
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    await db.query("insert into anchor.trades (ticker, status, qty, entry_at, entry_price, stop_price, target_price, exit_by, reason, conditions_version) values ('ACME','open',10,'2026-12-15T14:40:00Z',50,48,53,'2026-12-17','r',1)");
    await broker.submitOrder({ symbol: "ACME", side: "buy", qty: 10, type: "market", timeInForce: "day", clientOrderId: "seed" });
    broker.snapshots = async () => { throw new Error("data api down"); };
    const m = await monitor(db, broker, new Date("2026-12-17T20:45:00Z"));
    expect(m.exits).toBe(1);
  });
  it("a trade planned on an earlier day that never reached the open is cancelled", async () => {
    const broker = new FakeBroker();
    const plan = await db.query<{ id: number }>("insert into anchor.plans (trade_date, status, summary) values ('2026-12-14','planned','x') returning id");
    await db.query("insert into anchor.trades (ticker, plan_id, status, qty, reason, conditions_version) values ('OLD',$1,'planned',5,'r',1)", [plan[0].id]);
    await db.query("insert into anchor.plans (trade_date, status, summary) values ('2026-12-15','planned','x')");
    await executePlan(db, broker, new Date("2026-12-15T14:40:00Z"));
    expect((await tradesByStatus(db, ["planned"])).length).toBe(0);
    expect((await db.query<{ status: string }>("select status from anchor.trades where ticker = 'OLD'"))[0].status).toBe("cancelled");
  });
});

describe("more headline guards", () => {
  it.each([
    ["Acme Cuts Full-Year Outlook", "guidance_raise"], ["Acme Lowers Guidance", "guidance_raise"], ["Acme Loses Key Contract", "contract_win"],
    ["Acme Receives FDA Complete Response Letter", "fda_approval"], ["Acme Earnings Below Estimates", "earnings_beat"], ["Acme Calls Off Deal", "acquisition_target"],
    ["Acme Shares Slide Despite Raised Outlook", "guidance_raise"], ["Acme receives fuel subsidy money from government", "contract_win"],
  ])("refuses %s", (t, type) => expect(headlineConflict(t, type)).not.toBeNull());
  it("keeps ordinary good news", () => {
    expect(headlineConflict("Acme Raises Full-Year Outlook", "guidance_raise")).toBeNull();
    expect(headlineConflict("Acme wins $95 million Navy contract", "contract_win")).toBeNull();
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("temporary changes", () => {
  it("'pause until Monday' pauses now and resumes on Monday", async () => {
    await send("2026-12-15T13:00:00Z", { tradingEnabled: false }, { until_date: "2026-12-21" });
    expect((await at("2026-12-16T15:00:00Z")).tradingEnabled).toBe(false);
    expect((await at("2026-12-21T15:00:00Z")).tradingEnabled).toBe(true);
  });
  it("a temporary exclusion is lifted on its end date and nothing else moves", async () => {
    await send("2026-12-15T13:00:00Z", { addExcludedSectors: ["energy"], maxPositionPct: 7 }, { until_date: "2026-12-18" });
    expect((await at("2026-12-16T15:00:00Z")).excludedSectors).toContain("energy");
    const later = await at("2026-12-18T15:00:00Z");
    expect(later.excludedSectors).not.toContain("energy");
    expect(later.maxPositionPct).toBe(10);
  });
});

describe("live checks page data", () => {
  it("covers every rule once, with a verdict and evidence", async () => {
    const { getCompliance } = await import("@/lib/compliance");
    const v = await getCompliance(db, new Date("2026-12-15T16:00:00Z"));
    const ids = v.rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["paper", "cap", "cash", "hold", "stops", "news", "reason", "count", "report", "recipients", "changes", "learning", "broker", "cost", "dashboards"]));
    expect(v.counts.pass + v.counts.watch + v.counts.pending).toBe(v.rows.length);
    for (const r of v.rows) expect(r.evidence.length).toBeGreaterThan(10);
    expect(v.rows.find((r) => r.id === "paper")?.verdict).toBe("pass");
    expect(v.rows.find((r) => r.id === "learning")?.verdict).toBe("pending");
  });
  it("recognises a report that was sent before the open", async () => {
    const { getCompliance } = await import("@/lib/compliance");
    await db.query("insert into anchor.emails (direction, kind, to_addr, subject, body, ts, status) values ('out','daily_report','squad_1@pg27.mesaschool.co','r','b','2026-12-15T13:15:00Z','sent')");
    const v = await getCompliance(db, new Date("2026-12-15T16:00:00Z"));
    expect(v.rows.find((r) => r.id === "report")?.verdict).toBe("pass");
    expect(v.rows.find((r) => r.id === "recipients")?.verdict).toBe("pass");
  });
});

describe("pre-open self-review", () => {
  it("withdraws a trade whose link died or whose headline fails the check, keeps one that merely timed out, and tells the committee", async () => {
    const { buildPlan } = await import("@/lib/strategy/plan");
    const { preOpenReview } = await import("@/lib/strategy/review");
    const broker = new FakeBroker();
    for (const t of ["ACME", "BOLT", "CORE"]) {
      broker.setPrice(t, 50, 49.8);
      const nw = await db.query<{ id: number }>("insert into anchor.news_items (source_id, url, title, summary, published_at, tickers, content_hash, processed) values ('alpaca_news',$1,$2,$3,$4,$5,$6,true) returning id", [`https://example.com/${t}`, `${t} raises full year outlook`, `${t} raises full year outlook above prior guidance`, new Date("2026-12-15T11:00:00Z").toISOString(), [t], `h-${t}`]);
      await db.query("insert into anchor.events (news_id, ticker, company, sector, event_type, direction, magnitude, confidence, quote, model, rules_agree, injection_flag) values ($1,$2,$3,$4,'guidance_raise','up',0.8,0.9,$5,'test',true,false)", [nw[0].id, t, `${t} Inc`, t === "ACME" ? "technology" : t === "BOLT" ? "energy" : "financials", `${t} raises full year outlook above prior guidance`]);
    }
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html><head><title>ACME raises full year outlook BOLT CORE</title></head><body>acme bolt core raises full year outlook</body></html>", { status: 200, headers: { "content-type": "text/html" } })));
    const plan = await buildPlan(db, broker, new Date("2026-12-15T12:00:00Z"));
    expect(plan.chosen).toBe(3);
    // By 9:20 the headline of BOLT has been re-read as a cut, ACME's page is gone, CORE's server is only slow.
    await db.query("update anchor.trades set news_title = 'BOLT cuts full-year outlook' where ticker = 'BOLT'");
    const verify = async (url: string) => (url.endsWith("ACME") ? { ok: false, status: 404, finalUrl: null, note: "HTTP 404." } : { ok: false, status: null, finalUrl: null, note: "Could not open the link: timeout" });
    const r = await preOpenReview(db, broker, new Date("2026-12-15T13:20:00Z"), "2026-12-15", verify as never);
    expect(r.checked).toBe(3);
    expect(r.withdrawn.map((w) => w.ticker).sort()).toEqual(["ACME", "BOLT"]);
    const rows = await db.query<{ ticker: string; status: string; note: string }>("select ticker, status, note from anchor.trades order by ticker");
    expect(rows.find((x) => x.ticker === "CORE")?.status).toBe("planned");
    expect(rows.find((x) => x.ticker === "ACME")?.note).toMatch(/pre-open self-review: The news link no longer checks out/);
    expect(rows.find((x) => x.ticker === "BOLT")?.note).toMatch(/negative wording/);
    const chosen = (await db.query<{ chosen: { ticker: string }[] }>("select chosen from anchor.plans"))[0].chosen.map((c) => c.ticker);
    expect(chosen).toEqual(["CORE"]);
    const mail = await db.query<{ to_addr: string; kind: string; subject: string }>("select to_addr, kind, subject from anchor.emails where direction = 'out'");
    expect(mail.length).toBe(1);
    expect(mail[0]).toMatchObject({ to_addr: "squad_1@pg27.mesaschool.co", kind: "amendment" });
    vi.unstubAllGlobals();
  });

  it("does nothing when every planned trade still stands", async () => {
    const { preOpenReview } = await import("@/lib/strategy/review");
    const r = await preOpenReview(db, new FakeBroker(), new Date("2026-12-15T13:20:00Z"), "2026-12-15", (async () => ({ ok: true, status: 200, finalUrl: null, note: "ok" })) as never);
    expect(r).toEqual({ checked: 0, withdrawn: [], mailed: false });
  });
});

describe("built-in self-check in the health alerts", () => {
  it("says nothing before the events are due, and names each missed event once they are", async () => {
    const { getHealth } = await import("@/lib/views");
    const early = await getHealth(db, new Date("2026-12-16T12:00:00Z")); // 07:00 NY Wed
    expect((await getHealth(db, new Date("2026-12-15T16:00:00Z"))).alerts.join(" ")).not.toMatch(/pre-open review/); // the review did not exist yet on 15 Dec
    expect(early.alerts.filter((a) => /plan|pre-open|not sent at the open|resting stop/.test(a))).toEqual([]);
    const late = await getHealth(db, new Date("2026-12-16T15:30:00Z")); // 10:30 NY Wed, nothing has happened
    expect(late.alerts.join(" | ")).toMatch(/No plan exists for today/);
    expect(late.alerts.join(" | ")).toMatch(/pre-open review has not run/);
    const plan = await db.query<{ id: number }>("insert into anchor.plans (trade_date, status, summary) values ('2026-12-16','planned','x') returning id");
    await db.query("insert into anchor.trades (ticker, plan_id, status, qty, reason, conditions_version) values ('LATE',$1,'planned',5,'r',1)", [plan[0].id]);
    await db.query("insert into anchor.trades (ticker, status, qty, entry_at, entry_price, stop_price, exit_by, reason, conditions_version) values ('BARE','open',5,'2026-12-16T14:40:00Z',10,9,'2026-12-18','r',1)");
    await db.query("insert into anchor.job_runs (job, key, finished_at, ok) values ('preopen','2026-12-16', now(), true)");
    const a = (await getHealth(db, new Date("2026-12-16T15:30:00Z"))).alerts.join(" | ");
    expect(a).not.toMatch(/No plan exists/);
    expect(a).not.toMatch(/pre-open review has not run/);
    expect(a).toMatch(/1 planned trade was not sent at the open/);
    expect(a).toMatch(/1 open position has no resting stop/);
  });
  it("flags a position held past its last allowed day", async () => {
    const { getHealth } = await import("@/lib/views");
    await db.query("insert into anchor.trades (ticker, status, qty, entry_at, entry_price, stop_price, exit_by, reason, conditions_version) values ('OLDIE','open',5,'2026-12-15T14:40:00Z',10,9,'2026-12-17','r',1)");
    expect((await getHealth(db, new Date("2026-12-18T15:00:00Z"))).alerts.join(" | ")).toMatch(/OLDIE has been held longer than 3 trading days/);
    expect((await getHealth(db, new Date("2026-12-17T15:00:00Z"))).alerts.join(" | ")).not.toMatch(/OLDIE/);
  });
});

