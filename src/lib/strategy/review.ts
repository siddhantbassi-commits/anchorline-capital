import type { Queryable, Row } from "../db/port";
import { getEnv } from "../env";
import type { Broker } from "../exec/broker";
import { sendMail } from "../mail/transport";
import { nameMatches } from "../news/text";
import { verifyUrl, type VerifyResult } from "../news/verify";
import { audit, n } from "../store";
import { headlineConflict } from "./plan";

export interface ReviewResult {
  checked: number;
  withdrawn: { ticker: string; why: string }[];
  mailed: boolean;
}

/**
 * A second look at every buy planned for today, shortly before the open (9:20 AM New York). The morning plan is made at 7:30;
 * by now a link may have died, a headline may read differently under a stricter check, or the company name may not fit. Anything
 * that fails is withdrawn with a plain reason, shown on the dashboard and in the next report, and the committee is told by email.
 * A link that merely could not be reached this minute (timeout, server error) is never a reason to withdraw.
 */
export async function preOpenReview(q: Queryable, broker: Broker | null, now: Date, today: string, verify: (url: string, title: string, ticker: string | null) => Promise<VerifyResult> = verifyUrl): Promise<ReviewResult> {
  const rows = await q.query<Row>(
    `select t.id, t.ticker, t.news_title, t.event_type, t.news_url, t.news_id, t.plan_id, n.summary
     from anchor.trades t join anchor.plans p on p.id = t.plan_id left join anchor.news_items n on n.id = t.news_id
     where t.status = 'planned' and p.trade_date = $1 order by t.id`,
    [today],
  );
  const out: ReviewResult = { checked: rows.length, withdrawn: [], mailed: false };
  for (const t of rows) {
    const ticker = String(t.ticker);
    const title = String(t.news_title ?? "");
    let why: string | null = headlineConflict(title, String(t.event_type ?? ""));
    if (!why && broker) {
      const asset = await broker.asset(ticker).catch(() => null);
      if (asset?.name && !nameMatches(asset.name, ticker, `${title} ${String(t.summary ?? "")}`)) why = `The headline no longer fits ${ticker} (${asset.name}) on a second look.`;
    }
    if (!why && t.news_url) {
      const v = await verify(String(t.news_url), title, ticker);
      if (t.news_id != null) await q.query("update anchor.news_items set url_status = $2, url_verified = $3, url_verified_at = now(), url_final = $4, verify_note = $5 where id = $1", [n(t.news_id), v.status, v.ok, v.finalUrl, v.note]);
      // Only a definite answer counts: the page is gone (404/410) or opened but is not this story. A timeout, a 5xx or a rate limit is not evidence.
      const definite = !v.ok && v.status != null && v.status < 500 && v.status !== 429;
      if (definite) why = `The news link no longer checks out: ${v.note}`;
    }
    if (!why) continue;
    const note = `Withdrawn by the 9:20 AM pre-open self-review: ${why}`.slice(0, 500);
    await q.query("update anchor.trades set status = 'cancelled', note = $2, updated_at = now() where id = $1 and status = 'planned'", [n(t.id), note]);
    if (t.plan_id != null) {
      await q.query(
        "update anchor.plans set chosen = coalesce((select jsonb_agg(x) from jsonb_array_elements(chosen) x where x->>'ticker' <> $2), '[]'::jsonb), summary = coalesce(summary, '') || $3 where id = $1",
        [n(t.plan_id), ticker, ` ${ticker} was withdrawn by the pre-open self-review.`],
      );
    }
    await audit(q, "plan", `${ticker} withdrawn by the pre-open self-review: ${why}`, { tradeId: n(t.id) });
    out.withdrawn.push({ ticker, why });
  }
  if (out.withdrawn.length > 0) {
    const kept = rows.length - out.withdrawn.length;
    const text = [
      "Hello,",
      "",
      `This is the Anchorline pilot desk. At 9:20 AM New York time, before the market opened, the system took a second look at the ${rows.length} trade${rows.length === 1 ? "" : "s"} planned for today and withdrew ${out.withdrawn.length}:`,
      "",
      ...out.withdrawn.map((w) => ` - ${w.ticker}: ${w.why}`),
      "",
      kept > 0 ? `${kept} planned trade${kept === 1 ? " stands" : "s stand"} and will be sent at the open as planned.` : "No planned trade stands, so nothing will be bought at the open unless a later pass in the session finds a new idea that passes every check.",
      "",
      "Nothing else changed. The withdrawn trades are listed with their reasons on the dashboard.",
    ].join("\n");
    const r = await sendMail(q, { to: getEnv().reportTo, subject: `Pre-open review: ${out.withdrawn.length} planned trade${out.withdrawn.length === 1 ? "" : "s"} withdrawn today`, text, kind: "amendment" } as never).catch(() => ({ sent: false }));
    out.mailed = Boolean((r as { sent?: boolean }).sent);
  }
  return out;
}
