import { getEnv } from "../env";
import { applyMigrations } from "./migrate";
import { createPgDb } from "./pg";
import { createPgliteDb } from "./pglite";
import { DbUnavailableError, type Db } from "./port";

export * from "./port";
export { applyMigrations } from "./migrate";

/**
 * DATABASE_URL set: Postgres (Supabase). Not set outside production: an in-memory PGlite (tests, local work).
 * Not set in production: no database, and every write is refused. The app never falls back to a database that forgets.
 */
export type DbMode = "pg" | "pglite" | "none";

export function dbMode(env = getEnv()): DbMode {
  if (env.databaseUrl) return "pg";
  if (!env.isProduction && !env.onVercel) return "pglite";
  return "none";
}

interface Holder {
  promise: Promise<Db> | null;
  override: Db | null;
}
const g = globalThis as unknown as { __anchorDb?: Holder };
const holder: Holder = (g.__anchorDb ??= { promise: null, override: null });

export async function getDb(): Promise<Db> {
  if (holder.override) return holder.override;
  if (holder.promise) return holder.promise;
  const env = getEnv();
  const mode = dbMode(env);
  if (mode === "none") throw new DbUnavailableError("No DATABASE_URL is configured, so nothing can be saved.");
  const create = async (): Promise<Db> => {
    const db = mode === "pg" ? await createPgDb(env.databaseUrl) : await createPgliteDb();
    if (process.env.AUTO_MIGRATE !== "0") await applyMigrations(db);
    return db;
  };
  const p = create();
  holder.promise = p;
  try {
    return await p;
  } catch (e) {
    holder.promise = null;
    throw e instanceof DbUnavailableError ? e : new DbUnavailableError(`The database could not be reached: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export function setDbForTests(db: Db | null): void {
  holder.override = db;
}

export async function createMigratedPglite(): Promise<Db> {
  const db = await createPgliteDb();
  await applyMigrations(db);
  return db;
}
