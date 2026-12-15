import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMigratedPglite } from "@/lib/db";
import type { Db } from "@/lib/db/port";
import { seed, currentConditions, saveConditions } from "@/lib/store";
import { handleInbound } from "@/lib/mail/inbound";
import { looksAutomatic } from "@/lib/mail/text";
import { MailReading } from "@/lib/ai/mailread";
import type { InboundMail } from "@/lib/mail/transport";
import { buildPlan } from "@/lib/strategy/plan";
import { executePlan, tradesByStatus } from "@/lib/exec/trading";
import { FakeBroker } from "./helpers/fake-broker";

process.env.SMTP_USER = "pilot@example.org";
process.env.SMTP_APP_PASSWORD = "x";
process.env.MAIL_MODE = "sandbox";
process.env.AUTHORIZED_SENDER = "squad_1@pg27.mesaschool.co";
process.env.REPORT_TO = "squad_1@pg27.mesaschool.co";

let db: Db;
let uid = 1000;
const mail = (over: Partial<InboundMail> = {}): InboundMail => ({ uid: uid++, messageId: `<d${uid}@x>`, inReplyTo: null, from: "squad_1@pg27.mesaschool.co", fromName: "Karthik", to: "pilot@example.org", subject: "Change of conditions", text: "x", date: new Date("2026-12-15T12:00:00Z"), autoSubmitted: false, authResults: null, ...over });
const reading = (r: Record<string, unknown>) => async () => MailReading.parse({ intent: "conditions_change", claimed_author: "karthik", changes: {}, forbidden_requests: [], summary: "test", ...r });

beforeEach(async () => {
  db = await createMigratedPglite();
  await seed(db);
});

describe("a change that arrives after the morning plan still governs the morning's buys", () => {
  let broker: FakeBroker;
  beforeEach(async () => {
    broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    const nw = await db.query<{ id: number }>("insert into anchor.news_items (source_id, url, title, summary, published_at, tickers, content_hash, processed) values ('alpaca_news','https://example.com/acme','ACME raises full year outlook','ACME raises full year outlook above prior guidance',$1,$2,'h1',true) returning id", [new Date("2026-12-15T11:00:00Z").toISOString(), ["ACME"]]);
    await db.query("insert into anchor.events (news_id, ticker, company, sector, event_type, direction, magnitude, confidence, quote, model, rules_agree, injection_flag) values ($1,'ACME','ACME Inc','technology','guidance_raise','up',0.8,0.9,'ACME raises full year outlook above prior guidance','test',true,false)", [nw[0].id]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html><head><title>ACME raises full year outlook</title></head><body>acme raises full year outlook</body></html>", { status: 200, headers: { "content-type": "text/html" } })));
    const plan = await buildPlan(db, broker, new Date("2026-12-15T12:00:00Z"));
    expect(plan.chosen).toBe(1);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("an avoided sector blocks the buy at the open", async () => {
    const cur = await currentConditions(db, new Date("2026-12-15T13:00:00Z"));
    await saveConditions(db, { ...cur.params, excludedSectors: ["technology"] }, "avoid technology", "email", null, new Date("2026-12-15T13:00:00Z"));
    const rep = await executePlan(db, broker, new Date("2026-12-15T14:40:00Z"));
    expect(rep.placed).toBe(0);
    expect(broker.orders.length).toBe(0);
    const t = (await db.query<{ status: string; note: string }>("select status, note from anchor.trades"))[0];
    expect(t.status).toBe("cancelled");
    expect(t.note).toMatch(/avoided sector/);
  });

  it("a raised minimum score applies to ideas planned before the change", async () => {
    const cur = await currentConditions(db, new Date("2026-12-15T13:00:00Z"));
    await saveConditions(db, { ...cur.params, minScore: 0.95 }, "min score 0.95", "email", null, new Date("2026-12-15T13:00:00Z"));
    const rep = await executePlan(db, broker, new Date("2026-12-15T14:40:00Z"));
    expect(rep.placed).toBe(0);
    expect((await db.query<{ note: string }>("select note from anchor.trades"))[0].note).toMatch(/below the new minimum/);
  });

  it("an unrelated change does not cancel a planned buy", async () => {
    const cur = await currentConditions(db, new Date("2026-12-15T13:00:00Z"));
    await saveConditions(db, { ...cur.params, maxHoldTradingDays: 2 }, "hold 2 days", "email", null, new Date("2026-12-15T13:00:00Z"));
    const rep = await executePlan(db, broker, new Date("2026-12-15T14:40:00Z"));
    expect(rep.placed).toBe(1);
    expect((await tradesByStatus(db, ["submitted", "open"])).length).toBe(1);
  });
});

describe("a genuine email is never lost", () => {
  it("is retried when it was recorded but never finished, and not repeated once finished", async () => {
    const m = mail({ text: "Cap each stock at 5%." });
    await db.query("insert into anchor.emails (direction, kind, message_id, from_addr, to_addr, subject, body, ts, status) values ('in','inbound',$1,$2,'x','s','b',now(),'new')", [m.messageId, m.from]);
    const now = new Date("2026-12-15T12:10:00Z");
    const r = await handleInbound(db, m, { read: reading({ changes: { maxPositionPct: 5 } }), now });
    expect(r.status).toBe("applied");
    expect((await currentConditions(db, now)).params.maxPositionPct).toBe(5);
    const again = await handleInbound(db, m, { read: reading({ changes: { maxPositionPct: 5 } }), now });
    expect(again.status).toBe("duplicate");
    expect((await db.query("select 1 from anchor.emails where direction = 'in'")).length).toBe(1);
  });

  it("is left alone while another run is still working on it", async () => {
    const m = mail({ text: "Cap each stock at 5%." });
    const now = new Date("2026-12-15T12:10:00Z");
    await db.query("insert into anchor.emails (direction, kind, message_id, from_addr, to_addr, subject, body, ts, status) values ('in','inbound',$1,$2,'x','s','b',now(),'new')", [m.messageId, m.from]);
    await db.query("insert into anchor.kv (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = excluded.value", [`mailclaim:${m.messageId}`, JSON.stringify({ at: new Date(now.getTime() - 30_000).toISOString() })]);
    const r = await handleInbound(db, m, { read: reading({ changes: { maxPositionPct: 5 } }), now });
    expect(r).toMatchObject({ status: "duplicate", note: "in progress" });
  });

  it("is retried, not dropped, when the model is down and the plain reader understands nothing", async () => {
    const m = mail({ text: "Please be a bit more careful with how much we put into each name." });
    await expect(handleInbound(db, m, { read: undefined, now: new Date("2026-12-15T12:10:00Z") })).rejects.toThrow(/try again/);
  });
});

describe("a genuine instruction that sounds like an out-of-office line is not dropped", () => {
  it.each([
    ["Re: report", "I'm on leave from Thursday, so please pause new buying until I'm back. Karthik"],
    ["Re: report", "I am on holiday next week, so cap at 5%"],
    ["Re: report", "I'm away from my desk until Monday but please sell XYZ now"],
    ["Out of office - but one change", "Please set the cap to 5%."],
  ])("%s / %s goes to the reader", (s, b) => {
    expect(looksAutomatic(s, b)).toBe(false);
  });
  it.each([
    ["Automatic reply: report", "I am out of the office until Monday 21 Dec with limited access to email. I will reply when I return."],
    ["Out of office", "I'm currently out of the office. For urgent matters contact the front desk."],
  ])("a real auto-reply (%s) is still recognised", (s, b) => {
    expect(looksAutomatic(s, b)).toBe(true);
  });
});

describe("conditions versions keep every change", () => {
  it("an immediate change does not cancel one that was waiting to start", async () => {
    const t0 = new Date("2026-12-15T12:00:00Z");
    await handleInbound(db, mail({ text: "From Thursday cap each stock at 5%." }), { read: reading({ changes: { maxPositionPct: 5 }, effective_date: "2026-12-17" }), now: t0 });
    await handleInbound(db, mail({ text: "Also avoid energy stocks." }), { read: reading({ changes: { addExcludedSectors: ["energy"] } }), now: new Date("2026-12-16T12:00:00Z") });
    const wed = await currentConditions(db, new Date("2026-12-16T15:00:00Z"));
    expect(wed.params.excludedSectors).toContain("energy");
    expect(wed.params.maxPositionPct).toBe(10);
    const thu = await currentConditions(db, new Date("2026-12-17T15:00:00Z"));
    expect(thu.params.excludedSectors).toContain("energy");
    expect(thu.params.maxPositionPct).toBe(5);
  });
  it("a later-dated change builds on an earlier waiting one", async () => {
    await handleInbound(db, mail({ text: "From Thursday cap at 5%." }), { read: reading({ changes: { maxPositionPct: 5 }, effective_date: "2026-12-17" }), now: new Date("2026-12-15T12:00:00Z") });
    await handleInbound(db, mail({ text: "From Friday avoid energy." }), { read: reading({ changes: { addExcludedSectors: ["energy"] }, effective_date: "2026-12-18" }), now: new Date("2026-12-15T12:05:00Z") });
    const fri = await currentConditions(db, new Date("2026-12-18T15:00:00Z"));
    expect(fri.params.maxPositionPct).toBe(5);
    expect(fri.params.excludedSectors).toContain("energy");
  });
});

describe("headline and name checks", () => {
  it.each([
    ["Acme Reiterates Full-Year Outlook", "guidance_raise"],
    ["Acme is Reiterating its guidance for 2026", "guidance_raise"],
    ["Pfizer Snaps Up Metsera", "acquisition_target"],
    ["Acme Merges With Beta", "acquisition_target"],
    ["Beta rejects Acme takeover offer", "acquisition_target"],
    ["FDA declines to approve Acme's drug", "fda_approval"],
  ])("refuses %s", async (title, type) => {
    const { headlineConflict } = await import("@/lib/strategy/plan");
    expect(headlineConflict(title, type)).not.toBeNull();
  });
  it.each([
    ["Acme raises full-year outlook above expectations", "guidance_raise"],
    ["Beta to be acquired by Acme for $40 a share", "acquisition_target"],
    ["FDA approves Acme's drug for lung cancer", "fda_approval"],
    ["Acme wins $95 million contract", "contract_win"],
  ])("keeps %s", async (title, type) => {
    const { headlineConflict } = await import("@/lib/strategy/plan");
    expect(headlineConflict(title, type)).toBeNull();
  });
  it("matches whole words only, and known aliases", async () => {
    const { nameMatches } = await import("@/lib/news/text");
    expect(nameMatches("Meta Platforms, Inc. Class A Common Stock", "META", "Metals prices rise on supply fears")).toBe(false);
    expect(nameMatches("Meta Platforms, Inc. Class A Common Stock", "META", "Meta unveils new glasses")).toBe(true);
    expect(nameMatches("RTX Corporation Common Stock", "RTX", "Raytheon wins a Patriot contract")).toBe(true);
    expect(nameMatches("RTX Corporation Common Stock", "RTX", "NSPA awards COMLOG a contract for interceptors")).toBe(false);
  });
});

describe("a position never stays without its resting stop", () => {
  it("places the stop on the next minute if the first attempt failed", async () => {
    const { reconcile, monitor } = await import("@/lib/exec/trading");
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    const nw = await db.query<{ id: number }>("insert into anchor.news_items (source_id, url, title, summary, published_at, tickers, content_hash, processed) values ('alpaca_news','https://example.com/acme2','ACME raises full year outlook','ACME raises full year outlook above prior guidance',$1,$2,'h2',true) returning id", [new Date("2026-12-15T11:00:00Z").toISOString(), ["ACME"]]);
    await db.query("insert into anchor.events (news_id, ticker, company, sector, event_type, direction, magnitude, confidence, quote, model, rules_agree, injection_flag) values ($1,'ACME','ACME Inc','technology','guidance_raise','up',0.8,0.9,'ACME raises full year outlook above prior guidance','test',true,false)", [nw[0].id]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html><head><title>ACME raises full year outlook</title></head><body>acme raises full year outlook</body></html>", { status: 200, headers: { "content-type": "text/html" } })));
    await buildPlan(db, broker, new Date("2026-12-15T12:00:00Z"));
    await executePlan(db, broker, new Date("2026-12-15T14:40:00Z"));
    const real = broker.submitOrder.bind(broker);
    broker.submitOrder = async (o) => {
      if (o.type === "stop") throw new Error("Alpaca POST /v2/orders failed: HTTP 503");
      return real(o);
    };
    await reconcile(db, broker, new Date("2026-12-15T14:41:00Z"));
    expect((await tradesByStatus(db, ["open"]))[0].protectiveOrderId).toBeNull();
    broker.submitOrder = real;
    await monitor(db, broker, new Date("2026-12-15T14:42:00Z"));
    const t = (await tradesByStatus(db, ["open"]))[0];
    expect(t.protectiveOrderId).not.toBeNull();
    expect(broker.orders.filter((o) => o.type === "stop").length).toBe(1);
    await monitor(db, broker, new Date("2026-12-15T14:43:00Z"));
    expect(broker.orders.filter((o) => o.type === "stop").length).toBe(1);
    vi.unstubAllGlobals();
  });
});

describe("small defences", () => {
  it("keeps a bottom-posted reply and a P.S. after the signature", async () => {
    const { freshText } = await import("@/lib/mail/text");
    expect(freshText("Hi\n\nOn Tue, 15 Dec 2026, Anchorline <x@y.z> wrote:\n> Daily report\n> more\n\nPlease cap each stock at 5%")).toContain("cap each stock at 5%");
    expect(freshText("Report looks good.\n--\nKarthik\n\nP.S. pause all new buying")).toContain("pause all new buying");
    expect(freshText("Cap at 5%.\n\nOn Tue, 15 Dec 2026, X <x@y.z> wrote:\n> old text with 50% in TSLA")).not.toContain("TSLA");
  });
  it("never fetches private or local addresses", async () => {
    const { isPrivateHost, verifyUrl } = await import("@/lib/news/verify");
    for (const h of ["localhost", "127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.9", "169.254.169.254", "::1", "[fd00::1]", "service.internal"]) expect(isPrivateHost(h)).toBe(true);
    for (const h of ["example.com", "finance.yahoo.com", "172.32.0.1", "8.8.8.8"]) expect(isPrivateHost(h)).toBe(false);
    const r = await verifyUrl("http://169.254.169.254/latest/meta-data", "x y z", null, (async () => { throw new Error("must not be called"); }) as unknown as typeof fetch);
    expect(r.ok).toBe(false);
  });
  it("adds the live reading to the chart so it agrees with the headline", async () => {
    const { withLive } = await import("@/lib/views");
    const c = [{ ts: "2026-12-15T15:30:00.000Z", equity: 99760 }];
    expect(withLive(c, { source: "live", asOf: "2026-12-15T15:45:00.000Z", equity: 99799 }).at(-1)?.equity).toBe(99799);
    expect(withLive(c, { source: "recorded", asOf: "2026-12-15T15:45:00.000Z", equity: 99799 })).toEqual(c);
  });
  it("adds the real fill to the written reason", async () => {
    const { reconcile } = await import("@/lib/exec/trading");
    const broker = new FakeBroker();
    broker.setPrice("ACME", 50, 49.8);
    const nw = await db.query<{ id: number }>("insert into anchor.news_items (source_id, url, title, summary, published_at, tickers, content_hash, processed) values ('alpaca_news','https://example.com/acme3','ACME raises full year outlook','ACME raises full year outlook above prior guidance',$1,$2,'h3',true) returning id", [new Date("2026-12-15T11:00:00Z").toISOString(), ["ACME"]]);
    await db.query("insert into anchor.events (news_id, ticker, company, sector, event_type, direction, magnitude, confidence, quote, model, rules_agree, injection_flag) values ($1,'ACME','ACME Inc','technology','guidance_raise','up',0.8,0.9,'ACME raises full year outlook above prior guidance','test',true,false)", [nw[0].id]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html><head><title>ACME raises full year outlook</title></head><body>acme raises full year outlook</body></html>", { status: 200, headers: { "content-type": "text/html" } })));
    await buildPlan(db, broker, new Date("2026-12-15T12:00:00Z"));
    await executePlan(db, broker, new Date("2026-12-15T14:40:00Z"));
    await reconcile(db, broker, new Date("2026-12-15T14:41:00Z"));
    const reason = (await db.query<{ reason: string }>("select reason from anchor.trades"))[0].reason;
    expect(reason).toMatch(/Order filled: bought \d+ shares at \$50/);
    expect(reason).not.toMatch(/Plan: about/);
    await reconcile(db, broker, new Date("2026-12-15T14:42:00Z"));
    expect(((await db.query<{ reason: string }>("select reason from anchor.trades"))[0].reason.match(/Order filled/g) ?? []).length).toBe(1);
    vi.unstubAllGlobals();
  });
});
