import type { Db, Queryable, Row } from "./port";

/**
 * Postgres over `pg`, tuned for serverless and the Supabase pooler: a very small pool (each function instance holds at
 * most a few connections), short idle timeout, TLS without certificate verification (the pooler presents a certificate
 * that Node does not chain), and no named/prepared statements (transaction-mode poolers do not support them).
 */

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/;

/** Removes `sslmode` (pg would turn `require` into full verification and override our ssl option) and says if TLS applies. */
export function prepareConnection(url: string): { connectionString: string; ssl: false | { rejectUnauthorized: false } } {
  let ssl = true;
  let cleaned = url;
  try {
    const u = new URL(url);
    const mode = u.searchParams.get("sslmode");
    if (mode === "disable") ssl = false;
    if (LOCAL_HOST.test(u.hostname)) ssl = mode ? mode !== "disable" : false;
    u.searchParams.delete("sslmode");
    u.searchParams.delete("sslrootcert");
    cleaned = u.toString();
  } catch {
    // Not a parseable URL: let pg report it when it connects.
  }
  return { connectionString: cleaned, ssl: ssl ? { rejectUnauthorized: false } : false };
}

export async function createPgDb(url: string, opts: { max?: number } = {}): Promise<Db> {
  const pgModule = await import("pg");
  const { Pool, types } = pgModule.default;
  // Behave like the in-memory test database: plain YYYY-MM-DD for dates (no local-time shifting) and numbers for bigint ids and counts.
  types.setTypeParser(1082, (v: string) => v);
  types.setTypeParser(20, (v: string) => Number(v));
  const conn = prepareConnection(url);
  const pool = new Pool({
    connectionString: conn.connectionString,
    ssl: conn.ssl,
    max: opts.max ?? 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 8_000,
    statement_timeout: 20_000,
    allowExitOnIdle: true,
  });
  // An idle client dropped by the pooler must not crash the process.
  pool.on("error", () => undefined);

  const make = (run: (sql: string, params?: unknown[]) => Promise<{ rows: Row[] }>, runExec: (sql: string) => Promise<unknown>): Queryable => ({
    async query<T = Row>(sql: string, params?: unknown[]): Promise<T[]> {
      const r = await run(sql, params);
      return r.rows as T[];
    },
    async exec(sql: string): Promise<void> {
      await runExec(sql);
    },
  });

  const poolQ = make((s, p) => pool.query(s, p), (s) => pool.query(s));

  return {
    kind: "pg",
    query: poolQ.query,
    exec: poolQ.exec,
    async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const out = await fn(make((s, p) => client.query(s, p), (s) => client.query(s)));
        await client.query("commit");
        return out;
      } catch (e) {
        try {
          await client.query("rollback");
        } catch {
          // The connection is gone; the server rolls the transaction back.
        }
        throw e;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}
