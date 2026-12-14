/**
 * Development only: builds an in-memory database, loads the sample data and prints what the dashboards would read.
 *   SAMPLE_DATA=1 npx tsx scripts/seed-sample.mts
 * Refuses to run in production, on Vercel, or when DATABASE_URL is set. The normal way to see the sample data is
 *   SAMPLE_DATA=1 npm run dev
 * which seeds the in-memory database on the first request.
 */
import { createMigratedPglite } from "../src/lib/db";
import { seedSample, isSampleMode } from "../src/lib/sample/seed";
import { getAnandView, getKarthikView } from "../src/lib/views";
import { setBrokerForTests } from "../src/lib/exec/broker";
import { sampleBrokerIfEnabled } from "../src/lib/sample/sample-broker";

if (!isSampleMode()) {
  console.error("Sample mode is off. Needs SAMPLE_DATA=1, NODE_ENV not production, no VERCEL and no DATABASE_URL.");
  process.exit(1);
}
const db = await createMigratedPglite();
try {
  const counts = await seedSample(db);
  console.log("Seeded:", counts);
  setBrokerForTests(sampleBrokerIfEnabled());
  const k = await getKarthikView(db);
  const a = await getAnandView(db);
  console.log(`Trades ${k.trades.length}, plans ${k.plans.length}, emails ${k.emails.length}, curve points ${k.curve.length}`);
  console.log(`Pace ${k.pace.completed} completed + ${k.pace.open} open of ${k.pace.target}`);
  console.log(a.headline);
} finally {
  await db.close();
}
