/**
 * The only thing the rest of the app knows about the database: run SQL, run a transaction. Two implementations sit
 * behind it: `pg` (Supabase pooler, production) and PGlite (an in-process Postgres for tests and local development).
 * Timestamps cross this boundary as ISO strings going in and Date (or string) coming out; the store converts at the edge.
 */
export type Row = Record<string, unknown>;

export interface Queryable {
  /** One statement with $1.. parameters. Returns the rows (empty array for statements that return none). */
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** One or more statements, no parameters (migrations). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  readonly kind: "pg" | "pglite";
  /** Runs `fn` in one transaction: commit when it resolves, roll back when it throws. Use only the handed-in `q` inside. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** The database is not available and the app refuses to pretend otherwise (never an ephemeral DB in production). */
export class DbUnavailableError extends Error {
  readonly status = 503 as const;
  readonly code = "DB_UNAVAILABLE" as const;
  constructor(message = "The database is not configured or not reachable, so nothing can be saved right now.") {
    super(message);
    this.name = "DbUnavailableError";
  }
}

export const isDbUnavailable = (e: unknown): e is DbUnavailableError => e instanceof DbUnavailableError;

/** Postgres error code of a driver error (both `pg` and PGlite expose it as `code`), or undefined. */
export function sqlState(e: unknown): string | undefined {
  if (typeof e === "object" && e !== null && "code" in e) {
    const c = (e as { code?: unknown }).code;
    return typeof c === "string" ? c : undefined;
  }
  return undefined;
}

export const isUniqueViolation = (e: unknown): boolean => sqlState(e) === "23505";
/** `raise exception` from our own triggers (guard_no_contact, append-only history). */
export const isRaisedException = (e: unknown): boolean => sqlState(e) === "P0001";
