import type { Db, Queryable, Row } from "./port";

/** An in-process Postgres (WebAssembly). Memory only unless a data directory is given. Used by tests and local development. */
export async function createPgliteDb(dataDir?: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = dataDir ? new PGlite(dataDir) : new PGlite();
  await pg.waitReady;

  return {
    kind: "pglite",
    async query<T = Row>(sql: string, params?: unknown[]): Promise<T[]> {
      const r = await pg.query<T>(sql, params);
      return r.rows;
    },
    async exec(sql: string): Promise<void> {
      await pg.exec(sql);
    },
    async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
      return pg.transaction(async (t) =>
        fn({
          async query<R = Row>(sql: string, params?: unknown[]): Promise<R[]> {
            const r = await t.query<R>(sql, params);
            return r.rows;
          },
          async exec(sql: string): Promise<void> {
            await t.exec(sql);
          },
        }),
      );
    },
    async close() {
      await pg.close();
    },
  };
}
