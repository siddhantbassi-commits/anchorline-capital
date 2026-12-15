import type { Queryable, Row } from "../db/port";
import { getEnv } from "../env";
import { readPendingNews } from "../ai/events";
import { closeTrade, executePlan, learn, monitor, reconcile, snapshotEquity, sweepOrphans, tradesByStatus } from "../exec/trading";
import type { Broker } from "../exec/broker";
import { ingestAll } from "../news/ingest";
import { processInbox } from "../mail/inbound";
import { sendDailyReport } from "../mail/report";
import { acquireLease, audit, claimJob, finishJob, kvGet, kvSet, releaseJob, releaseLease } from "../store";
import { buildPlan } from "../strategy/plan";
import { preOpenReview } from "../strategy/review";
import { isTradingDay, nyParts } from "../time";

export interface TickReport {
  at: string;
  skipped?: string;
  steps: Record<string, unknown>;
  errors: string[];
}

const M = (h: number, m = 0): number => h * 60 + m;

/** Runs `fn` but gives up waiting after `ms`, so one slow outside service can never hold up the steps that matter. */
async function withBudget<T>(ms: number, label: string, fn: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([fn(), new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`${label} took longer than ${Math.round(ms / 1000)}s and was left to finish later`)), ms); })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * One pass of everything that must happen on its own. Called every minute by Supabase pg_cron and every five minutes by
 * GitHub Actions as a safety net. Every step is idempotent, so a late, duplicated or skipped tick never double-trades.
 *
 * Order matters: first what protects money (reconcile, exits, orders), then planning and the report, and only then the
 * slow outside services (mail, news, the model), each on a time budget so a hung service cannot stall an exit.
 * Times are New York: plan 07:30, report 08:15, orders from 09:35, monitoring 09:30 to 16:00, learning after 16:05.
 */
export async function runTick(q: Queryable, broker: Broker | null, now = new Date(), only?: string): Promise<TickReport> {
  const env = getEnv();
  const rep: TickReport = { at: now.toISOString(), steps: {}, errors: [] };
  if (!(await acquireLease(q, "tick", 100))) return { ...rep, skipped: "another tick is running" };
  const step = async (name: string, fn: () => Promise<unknown>, budgetMs = 0): Promise<void> => {
    if (only && only !== name) return;
    try {
      rep.steps[name] = budgetMs ? await withBudget(budgetMs, name, fn) : await fn();
    } catch (e) {
      const msg = `${name}: ${e instanceof Error ? e.message.slice(0, 240) : String(e)}`;
      const slow = /left to finish later/.test(msg);
      if (!slow) rep.errors.push(msg);
      await audit(q, slow ? "slow" : "error", slow ? `The ${name} step took longer than its time budget this minute and carries on in the background (nothing needs doing).` : msg);
    }
  };
  try {
    await kvSet(q, "last_tick", { at: now.toISOString() });
    const p = nyParts(now);
    const minute = p.hh * 60 + p.mm;
    const today = p.date;
    const td = isTradingDay(today);
    const inWindow = td && today >= env.pilotStart && today <= env.pilotEnd;
    const marketHours = td && minute >= M(9, 30) && minute < M(16, 0);

    // 1. What protects money, using only the broker and our own database.
    if (broker) {
      const live = await tradesByStatus(q, ["submitted", "open", "closing"]);
      if (live.length > 0 || only === "reconcile") await step("reconcile", async () => await reconcile(q, broker, now), 40_000);
      if (marketHours) {
        await step("sweep", async () => await sweepOrphans(q, broker, now), 20_000);
        await step("liquidate", async () => {
          const flag = await kvGet<{ all: boolean; tickers: string[]; notBefore?: string | null }>(q, "liquidate");
          if (!flag) return "none";
          if (flag.notBefore && now.getTime() < new Date(flag.notBefore).getTime()) return "scheduled";
          const open = await tradesByStatus(q, ["open"]);
          const targets = open.filter((t) => flag.all || flag.tickers.includes(t.ticker.toUpperCase()));
          let closed = 0;
          for (const t of targets) if (await closeTrade(q, broker, t, "karthik_instruction", "Sold because Karthik asked for it by email.")) closed++;
          if (targets.length === 0 || closed === targets.length) await q.query("delete from anchor.kv where key = 'liquidate'");
          return { targets: targets.length, closed };
        }, 40_000);
        await step("monitor", async () => await monitor(q, broker, now), 50_000);
        if (inWindow && minute >= M(9, 35) && minute < M(13, 5)) {
          await step("execute", async () => await executePlan(q, broker, now), 50_000);
          // Market orders usually fill within a second: record the fills (and place the protective stops) in the same pass.
          if (((rep.steps.execute as { placed?: number } | undefined)?.placed ?? 0) > 0) {
            await new Promise((r) => setTimeout(r, 1200));
            await step("reconcile_after_orders", async () => await reconcile(q, broker, now), 40_000);
          }
        }
        await step("snapshot", async () => {
          const last = (await kvGet<{ at: string }>(q, "last_snapshot"))?.at;
          if (last && now.getTime() - new Date(last).getTime() < 4.5 * 60_000) return "recent";
          const s = await snapshotEquity(q, broker);
          await kvSet(q, "last_snapshot", { at: now.toISOString() });
          return s;
        }, 20_000);
      } else if (td && minute >= M(16, 0) && minute < M(20, 0) && (await tradesByStatus(q, ["open", "closing", "submitted"])).length > 0) {
        await step("snapshot", async () => {
          const last = (await kvGet<{ at: string }>(q, "last_snapshot"))?.at;
          if (last && now.getTime() - new Date(last).getTime() < 25 * 60_000) return "recent";
          const s = await snapshotEquity(q, broker);
          await kvSet(q, "last_snapshot", { at: now.toISOString() });
          return s;
        }, 20_000);
      }
    } else {
      rep.errors.push("broker: not configured (Alpaca paper keys missing); no trading steps ran.");
    }

    // 2. Mail first (a pause or a new cap must be known before planning), then news, each on a time budget.
    await step("mail", async () => (env.smtpUser ? await processInbox(q, now) : "mailbox not configured"), 25_000);
    await step("ingest", async () => {
      const last = (await kvGet<{ at: string }>(q, "last_ingest"))?.at;
      if (last && now.getTime() - new Date(last).getTime() < 8 * 60_000 && only !== "ingest") return "recent";
      const r = await ingestAll(q, now.getTime());
      await kvSet(q, "last_ingest", { at: now.toISOString() });
      return { added: r.added, sources: r.perSource.map((s) => `${s.id}:${s.ok ? s.added : "err"}`) };
    }, 30_000);
    await step("read", async () => await readPendingNews(q, 40), 40_000);

    // 3. Planning and the daily report. The report always goes out, with a plan or with the honest reason there is none.
    if (broker && inWindow && minute >= M(7, 30) && minute < M(12, 0)) {
      await step("plan", async () => {
        if (!(await claimJob(q, "plan", today))) return "already planned";
        try {
          const r = await buildPlan(q, broker, now, { tradeDate: today });
          await finishJob(q, "plan", today, true, r);
          await q.query("delete from anchor.kv where key = 'plan_error'");
          return r;
        } catch (e) {
          await releaseJob(q, "plan", today);
          await kvSet(q, "plan_error", { at: now.toISOString(), message: e instanceof Error ? e.message.slice(0, 300) : String(e) });
          throw e;
        }
      }, 90_000);
    }
    if (inWindow && minute >= M(8, 15) && minute < M(20, 0)) {
      await step("report", async () => {
        let plan = (await q.query<Row>("select report_sent_at from anchor.plans where trade_date = $1", [today]))[0];
        if (plan?.report_sent_at) return "already sent";
        // No plan by now (data outage, late scheduler, bad keys): the report still goes out and says why nothing is planned.
        const waitForPlan = broker && minute < M(8, 45) && !(await kvGet(q, "plan_error"));
        if (!plan && waitForPlan) return "waiting for the plan";
        if (!plan) {
          const err = await kvGet<{ message: string }>(q, "plan_error");
          const reason = !broker ? "The trading account connection is not available, so no plan could be made." : err ? `The plan could not be built: ${err.message}` : "No plan was built before the report time.";
          await q.query(
            `insert into anchor.plans (trade_date, status, summary, quiet, quiet_reason) values ($1,'quiet',$2,true,$3) on conflict (trade_date) do nothing`,
            [today, `No trade planned for ${today}. ${reason}`, reason],
          );
        }
        if (!(await claimJob(q, "report", today))) return "claimed";
        try {
          const r = await sendDailyReport(q, broker, now, today);
          const ok = r.sent || r.note.startsWith("Stored");
          await finishJob(q, "report", today, ok, r);
          if (!ok) await releaseJob(q, "report", today);
          return r;
        } catch (e) {
          await releaseJob(q, "report", today);
          throw e;
        }
      }, 60_000);
    }
    // A second look at the day's planned buys shortly before the open: anything that no longer holds up is withdrawn (and the committee told).
    if (broker && inWindow && minute >= M(9, 15) && minute < M(9, 35) && !(only && only !== "preopen")) {
      await step("preopen", async () => {
        if (!(await claimJob(q, "preopen", today))) return "already done";
        try {
          const r = await preOpenReview(q, broker, now, today);
          await finishJob(q, "preopen", today, true, r);
          return r;
        } catch (e) {
          await releaseJob(q, "preopen", today);
          throw e;
        }
      }, 40_000);
    }
    // Later passes in the same session: fresh news during the morning can still be acted on, up to the daily allowance.
    if (broker && inWindow && minute >= M(10, 30) && minute < M(13, 0) && !(only && only !== "intraday")) {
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
      }, 90_000);
    }

    // 4. Learning from closed trades.
    if (td && minute >= M(16, 5)) await step("learn", async () => await learn(q));
    else await step("learn", async () => ((await q.query<Row>("select 1 from anchor.trades where status = 'closed' and learned = false limit 1")).length ? await learn(q) : 0));
  } finally {
    await releaseLease(q, "tick");
  }
  return rep;
}
