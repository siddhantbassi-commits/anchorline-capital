// Schedules a once-a-minute call to /api/worker/tick from inside Supabase (pg_cron + pg_net).
// Run: node scripts/schedule-tick.mjs https://<your-app>.vercel.app
// Reads DATABASE_URL_MIGRATE (or DATABASE_URL) and CRON_SECRET from .env.local. Prints no secrets.
import fs from "node:fs";
import pg from "pg";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => l && !l.startsWith("#") && l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const appUrl = (process.argv[2] || "").replace(/\/+$/, "");
if (!appUrl) { console.error("Usage: node scripts/schedule-tick.mjs https://your-app.vercel.app"); process.exit(1); }
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const client = new pg.Client({ connectionString: env.DATABASE_URL_MIGRATE || env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  await client.query("create extension if not exists pg_cron");
  await client.query("create extension if not exists pg_net");
  const call =
    "select net.http_post(url := " + q(appUrl + "/api/worker/tick") +
    ", headers := jsonb_build_object('x-cron-secret', " + q(env.CRON_SECRET) + ", 'content-type', 'application/json')" +
    ", body := '{}'::jsonb, timeout_milliseconds := 55000)";
  const old = await client.query("select jobid from cron.job where jobname = 'anchorline-tick'");
  for (const row of old.rows) await client.query("select cron.unschedule($1::bigint)", [row.jobid]);
  const r = await client.query("select cron.schedule('anchorline-tick', '* * * * *', $1) as id", [call]);
  console.log("Scheduled every minute: job", r.rows[0].id, "->", appUrl + "/api/worker/tick");
} finally {
  await client.end();
}
