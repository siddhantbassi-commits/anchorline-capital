import { getDb, type Db } from "./db";
import { seed } from "./store";

const g = globalThis as unknown as { __anchorSeeded?: Promise<void> };

/** The database, with first-run data (conditions v1, sources, families) in place. Safe to call on every request. */
export async function getReadyDb(): Promise<Db> {
  const db = await getDb();
  if (!g.__anchorSeeded) g.__anchorSeeded = seed(db).catch((e) => { g.__anchorSeeded = undefined; throw e; });
  await g.__anchorSeeded;
  return db;
}
