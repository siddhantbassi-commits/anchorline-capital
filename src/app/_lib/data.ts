import { getReadyDb } from "@/lib/runtime";
import type { Db } from "@/lib/db";

/** The ready database. In development sample mode only, the sample rows are loaded once first. Otherwise a plain getReadyDb(). */
export async function getData(): Promise<Db> {
  const db = await getReadyDb();
  if (process.env.SAMPLE_DATA === "1") {
    const { ensureSampleSeed } = await import("@/lib/sample/seed");
    await ensureSampleSeed(db);
  }
  return db;
}
