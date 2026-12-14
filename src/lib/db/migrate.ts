import type { Db } from "./port";
import { MIGRATIONS } from "./migrations";

const LOCK_KEY = 7_340_112;

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

/** Applies the embedded migrations once each. Safe if two instances start together (advisory lock inside the transaction). */
export async function applyMigrations(db: Db): Promise<MigrationResult> {
  const result: MigrationResult = { applied: [], skipped: [] };
  await db.exec("create schema if not exists anchor");
  await db.exec("create table if not exists anchor.schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  for (const m of MIGRATIONS) {
    await db.tx(async (q) => {
      await q.query("select pg_advisory_xact_lock($1)", [LOCK_KEY]);
      const done = await q.query("select name from anchor.schema_migrations where name = $1", [m.name]);
      if (done.length > 0) {
        result.skipped.push(m.name);
        return;
      }
      try {
        await q.exec(m.sql);
      } catch (e) {
        throw new Error(`Migration ${m.name} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      await q.query("insert into anchor.schema_migrations (name) values ($1)", [m.name]);
      result.applied.push(m.name);
    });
  }
  return result;
}
