import { randomBytes } from "node:crypto";
import type { Queryable, Row } from "./db/port";
import { INITIAL_CONDITIONS, type Conditions } from "./strategy/conditions";
import { SOURCES } from "./news/adapters";

/** Small helpers over the database. Numbers come back from Postgres `numeric` as strings, so everything goes through n(). */

export const n = (v: unknown, d = 0): number => {
  if (v == null) return d;
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : d;
};
export const nn = (v: unknown): number | null => (v == null || v === "" ? null : n(v, NaN)) as number | null;
export const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

export async function audit(q: Queryable, kind: string, message: string, data?: unknown): Promise<void> {
  try {
    await q.query("insert into anchor.audit (kind, message, data) values ($1, $2, $3)", [kind, message.slice(0, 2000), data === undefined ? null : JSON.stringify(data)]);
  } catch {
    // The audit trail must never take a job down.
  }
}

export async function kvGet<T>(q: Queryable, key: string): Promise<T | null> {
  const r = await q.query<{ value: T }>("select value from anchor.kv where key = $1", [key]);
  return r[0]?.value ?? null;
}
export async function kvSet(q: Queryable, key: string, value: unknown): Promise<void> {
  await q.query("insert into anchor.kv (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()", [key, JSON.stringify(value)]);
}

export interface ConditionsRow {
  version: number;
  effectiveFrom: string;
  params: Conditions;
  summary: string;
  source: string;
}

export async function currentConditions(q: Queryable, at: Date = new Date()): Promise<ConditionsRow> {
  const r = await q.query<Row>("select version, effective_from, params, summary, source from anchor.conditions where effective_from <= $1 order by effective_from desc, version desc limit 1", [at.toISOString()]);
  if (!r[0]) return { version: 0, effectiveFrom: new Date(0).toISOString(), params: INITIAL_CONDITIONS, summary: "Defaults (not yet saved).", source: "initial" };
  const row = r[0];
  return { version: n(row.version), effectiveFrom: iso(row.effective_from) as string, params: { ...INITIAL_CONDITIONS, ...(row.params as Conditions) }, summary: String(row.summary), source: String(row.source) };
}

export async function saveConditions(q: Queryable, params: Conditions, summary: string, source: "initial" | "email" | "operator", emailId: number | null, effectiveFrom = new Date()): Promise<number> {
  const r = await q.query<{ v: number }>("select coalesce(max(version), 0) + 1 as v from anchor.conditions");
  const version = n(r[0].v);
  await q.query("insert into anchor.conditions (version, effective_from, params, summary, source, email_id) values ($1, $2, $3, $4, $5, $6)", [version, effectiveFrom.toISOString(), JSON.stringify(params), summary, source, emailId]);
  return version;
}

export const FAMILY_SHARES = [14.2, 11.5, 10.8, 9.6, 8.9, 8.1, 7.4, 6.7, 5.6, 5.1, 4.4, 3.5, 2.8, 1.4];

/** First-run data: version 1 of the conditions, the source list and the 14 client families. Safe to call repeatedly. */
export async function seed(q: Queryable): Promise<void> {
  const has = await q.query("select 1 from anchor.conditions limit 1");
  if (has.length === 0) await saveConditions(q, INITIAL_CONDITIONS, INITIAL_CONDITIONS.notes[0], "initial", null, new Date("2026-12-14T00:00:00Z"));
  for (const s of SOURCES) {
    await q.query(
      `insert into anchor.sources (id, name, kind, homepage, prior_alpha, prior_beta, alpha, beta) values ($1,$2,$3,$4,$5,$6,$5,$6)
       on conflict (id) do update set name = excluded.name, kind = excluded.kind, homepage = excluded.homepage`,
      [s.id, s.name, s.kind, s.homepage, s.priorAlpha, s.priorBeta],
    );
  }
  const fam = await q.query("select 1 from anchor.families limit 1");
  if (fam.length === 0) {
    for (let i = 0; i < FAMILY_SHARES.length; i++) {
      const id = `F${String(i + 1).padStart(2, "0")}`;
      await q.query("insert into anchor.families (id, name, contact, share_pct, token) values ($1,$2,$3,$4,$5)", [id, `Family ${String(i + 1).padStart(2, "0")}`, `Point of contact, Family ${String(i + 1).padStart(2, "0")}`, FAMILY_SHARES[i], randomBytes(9).toString("hex")]);
    }
  }
}

/** Lease so two overlapping ticks never run the same job. Returns true when this caller holds the lease. */
export async function acquireLease(q: Queryable, name: string, seconds: number): Promise<boolean> {
  const r = await q.query<{ ok: boolean }>(
    `insert into anchor.kv (key, value) values ($1, to_jsonb($2::text))
     on conflict (key) do update set value = excluded.value, updated_at = now()
     where anchor.kv.updated_at < now() - make_interval(secs => $3)
     returning true as ok`,
    [`lease:${name}`, new Date().toISOString(), seconds],
  );
  return r.length > 0;
}
export async function releaseLease(q: Queryable, name: string): Promise<void> {
  await q.query("update anchor.kv set updated_at = now() - interval '1 day' where key = $1", [`lease:${name}`]);
}

/** Claims a once-per-key job. Returns true only for the first caller. */
export async function claimJob(q: Queryable, job: string, key: string): Promise<boolean> {
  // A claim that never finished (the function was killed mid-job) is considered abandoned after four minutes and can be taken again.
  const r = await q.query(
    `insert into anchor.job_runs (job, key) values ($1, $2)
     on conflict (job, key) do update set started_at = now()
       where anchor.job_runs.finished_at is null and anchor.job_runs.started_at < now() - interval '4 minutes'
     returning id`,
    [job, key],
  );
  return r.length > 0;
}
export async function finishJob(q: Queryable, job: string, key: string, ok: boolean, detail: unknown): Promise<void> {
  await q.query("update anchor.job_runs set finished_at = now(), ok = $3, detail = $4 where job = $1 and key = $2", [job, key, ok, JSON.stringify(detail ?? null)]);
}
export async function releaseJob(q: Queryable, job: string, key: string): Promise<void> {
  await q.query("delete from anchor.job_runs where job = $1 and key = $2 and (ok is distinct from true)", [job, key]);
}
