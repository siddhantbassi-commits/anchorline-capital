/**
 * Applies the embedded migrations to the database in DATABASE_URL (from the environment or .env.local). Safe to repeat.
 *   npm run db:migrate
 */
import fs from "node:fs";
import { applyMigrations } from "../src/lib/db/migrate";
import { createPgDb } from "../src/lib/db/pg";

for (const f of [".env.local", ".env"]) {
  if (fs.existsSync(f)) {
    try {
      process.loadEnvFile(f);
    } catch {
      // not fatal
    }
  }
}

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("DATABASE_URL is not set (.env.local or the shell).");
  process.exit(1);
}
const db = await createPgDb(url, { max: 1 });
try {
  const r = await applyMigrations(db);
  for (const f of r.applied) console.log(`applied  ${f}`);
  for (const f of r.skipped) console.log(`skipped  ${f}`);
  console.log(r.applied.length ? `Done: ${r.applied.length} applied.` : "Database is up to date.");
} finally {
  await db.close();
}
