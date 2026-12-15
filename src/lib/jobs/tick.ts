import type { Queryable, Row } from "../db/port";
import { getEnv } from "../env";
import { readPendingNews } from "../ai/events";
import { closeTrade, executePlan, learn, monitor, reconcile, snapshotEquity, tradesByStatus } from "../exec/trading";
import type { Broker } from "../exec/broker";
import { ingestAll } from "../news/ingest";
import { processInbox } from "../mail/inbound";
import { sendDailyReport } from "../mail/report";
import { acquireLease, audit, claimJob, finishJob, kvGet, kvSet, n, releaseJob, releaseLease } from "../store";
import { buildPlan } from "../strategy/plan";
import { isTradingDay, nyParts } from "../time";

export interface TickReport {
  at: string;
  skipped?: string;
  steps: Record<string, unknown>;
  errors: string[];
}

const M = (h: number, m = 0): number => h * 60 + m;

/**
 * One pass of everything that must happen on its own. Called every minute by Supabase pg_cron and every five minutes by
 * GitHub Actions as a safety net. Every step is idempotent, so a late, duplicated or skipped tick never double-trades.
 * Time rules (New York): plan 07:30, report 08:15, orders from 09:35, monitoring 09:30 to 16:00, learning after 16:05.
 */
export async function runTick(q: Queryable, broker: Broker | null, now = new Date(), only?: string): Promise<TickReport> {
  const env = getEnv();
  const rep: TickReport = { at: now.toISOString(), steps: {}, errors: [] };
  if (!(await acquireLease(q, "tick", 100))) return { ...rep, skipped: "another tick is running" };
  const step = async (name: string, fn: () => Promise<unknown>): Promise<void> => {
    if (only && only !== name) return;
    try {
      rep.steps[name] = await fn();
    } catch (e) {
      const msg = `${name}: ${e instanceof Error ? e.message.slice(0, 240) : String(e)}`;
      rep.errors.push(msg);
      await audit(q, "error", msg);
    }
  };
  try {
    await kvSet(q, "last_tick", { at: now.toISOString() });
    const p = nyParts(now);
    const minute = p.hh * 60 + p.mm;
    const today = p.date;
    const td = isTradingDay(today);
    const inWindow = td && today >= env.pilotStart && today <= env.pilotEnd;

    await step("mail", async () => (env.smtpUser ? await processInbox(q, now) : "mailbox not configured"));

    await step("ingest", async () => {
      const last = (await kvGet<{ at: string }>(q, "last_ingest"))?.at;
      if (last && now.getTime() - new Date(last).getTime() < 8 * 60_000 && only !== "ingest") return "recent";
      const r = await ingestAll(q, now.getTime());
      await kvSet(q, "last_ingest", { at: now.toISOString() });
      return { added: r.added, sources: r.perSource.map((s) => `${s.id}:${s.ok ? s.added : "err"}`) };
    });
    await step("read", async () => await readPendingNews(q, 40));

    if (!broker) {
      rep.errors.push("broker: not configured (Alpaca paper keys missing); no trading steps ran.");
      return rep;
    }

    // Planning and reporting
    if (inWindow && minute >= M(7, 30) && minute < M(10, 0)) {
      await step("plan", async () => {
        if (!(await claimJob(q, "plan", today))) return "already planned";
        try {
          const r = await buildPlan(q, broker, now, { tradeDate: today });
          await finishJob(q, "plan", today, true, r);
          return r;
        } catch (e) {
          await releaseJob(q, "plan", today);
          throw e;
        }
      });
    }
    if (inWindow && minute >= M(8, 15) && minute < M(20, 0)) {
      await step("report", async () => {
        const has = (await q.query<Row>("select report_sent_at from anchor.plans where trade_date = $1", [today]))[0];
        if (!has) return "no plan yet";
        if (has.report_sent_at) return "already sent";
        if (!(await claimJob(q, "report", today))) return "claimed";
        try {
          const r = await sendDailyReport(q, broker, now, today);
          await finishJob(q, "report", today, r.sent || r.note.startsWith("Stored"), r);
          if (!r.sent && !r.note.startsWith("Stored")) await releaseJob(q, "report", today);
          return r;
        } catch (e) {
          await releaseJob(q, "report", today);
          throw e;
        }
      });
    }

    // Later passes in the same session: fresh news during the morning can still be acted on, up to the daily allowance.
    if (inWindow && minute >= M(10, 30) && minute < M(13, 0) && !(only && only !== "intraday")) {
      const slot = `${today}-${p.hh}-${p.mm >= 30 ? 30 : 0}`;
      await step("intraday", async () => {
        const base = (await q.query<Row>("select 1 from anchor.plans where trade_date = $1", [today]))[0];
        if (!base) return "no base plan";
        if (!(await claimJob(q, "intraday", slot))) return "already done";
        try {
          const r = await buildPlan(q, broker, now, { tradeDate: today, append: true });
          await finishJob(q, "intraday", slot, true, r);
          return r;
        } catch (e) {
          await releaseJob(q, "intraday", slot);
          throw e;
        }
      });
    }

    // Orders at the open, and for anything added later in the morning
    if (inWindow && minute >= M(9, 35) && minute < M(13, 5)) await step("execute", async () => await executePlan(q, broker, now));

    // Anything submitted or closing is reconciled whenever it exists, market open or not.
    const live = await tradesByStatus(q, ["submitted", "open", "closing"]);
    if (live.length > 0 || only === "reconcile") {
      await step("reconcile", async () => await reconcile(q, broker, now));
    }
    const marketHours = td && minute >= M(9, 30) && minute < M(16, 0);
    if (marketHours) {
      await step("liquidate", async () => {
        const flag = await kvGet<{ all: boolean; tickers: string[] }>(q, "liquidate");
        if (!flag) return "none";
        const open = await tradesByStatus(q, ["open"]);
        const targets = open.filter((t) => flag.all || flag.tickers.includes(t.ticker.toUpperCase()));
        let closed = 0;
        for (const t of targets) if (await closeTrade(q, broker, t, "karthik_instruction", "Sold because Karthik asked for it by email.")) closed++;
        if (targets.length === 0 || closed === targets.length) await q.query("delete from anchor.kv where key = 'liquidate'");
        return { targets: targets.length, closed };
      });
      await step("monitor", async () => await monitor(q, broker, now));
      await step("snapshot", async () => {
        const last = (await kvGet<{ at: string }>(q, "last_snapshot"))?.at;
        if (last && now.getTime() - new Date(last).getTime() < 4.5 * 60_000) return "recent";
        const s = await snapshotEquity(q, broker);
        await kvSet(q, "last_snapshot", { at: now.toISOString() });
        return s;
      });
    } else if (live.length > 0 && td && minute >= M(16, 0) && minute < M(20, 0)) {
      await step("snapshot", async () => {
        const last = (await kvGet<{ at: string }>(q, "last_snapshot"))?.at;
        if (last && now.getTime() - new Date(last).getTime() < 25 * 60_000) return "recent";
        const s = await snapshotEquity(q, broker);
        await kvSet(q, "last_snapshot", { at: now.toISOString() });
        return s;
      });
    }
    // Past the last allowed day and the market is open: anything still held is sold (covers a missed tick).
    if (td && minute >= M(16, 5)) await step("learn", async () => await learn(q));
    else await step("learn", async () => ((await q.query<Row>("select 1 from anchor.trades where status = 'closed' and learned = false limit 1")).length ? await learn(q) : 0));
  } finally {
    await releaseLease(q, "tick");
  }
  void n;
  return rep;
}
