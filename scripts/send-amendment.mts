// One-off: sends the committee a correction to today's daily report through the system's own mail path (recorded in the emails table).
import fs from "node:fs";
const WANT = ["DATABASE_URL", "SMTP_USER", "SMTP_APP_PASSWORD", "REPORT_TO", "AUTHORIZED_SENDER", "MAIL_FROM_NAME"];
for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const i = line.indexOf("=");
  if (i > 0 && !line.startsWith("#") && WANT.includes(line.slice(0, i))) process.env[line.slice(0, i)] = line.slice(i + 1).trim().replace(/^"|"$/g, "");
}
process.env.MAIL_MODE = "live";
const { createPgDb } = await import("../src/lib/db/pg");
const { sendMail } = await import("../src/lib/mail/transport");
const { getEnv } = await import("../src/lib/env");
const db = await createPgDb(process.env.DATABASE_URL!, { max: 1 });
const text = `Correction to today's pilot report (Tue 15 Dec 2026)

The report sent at 18:45 IST said 8 trades were planned for the open. On a final review before the market opened, 4 of those 8 were withdrawn because the written reason did not fit the headline it came from. 4 trades remain.

Withdrawn (not bought):
 - PFE (Pfizer): the headline says Pfizer reaffirms its 2026 guidance; that is not a raise, so "raised outlook" overstated it.
 - ORCL (Oracle): the item is a market roundup (futures, Dow, Bitcoin) that mentions Oracle's earlier results, not a fresh Oracle event.
 - PBR.A (Petrobras): money received under government fuel-subsidy programmes is not a contract win.
 - AZN (AstraZeneca): it is the buyer in the Rhythm Pharmaceuticals deal, not the target, so the headline gives no reliable lift for AZN.

Still planned for the open (orders from 09:35 New York, 20:05 IST): RTX, CMCSA, DLR, EQIX, each about 4% of the portfolio, each with its news link and written reason on the dashboard.

The dashboard plan record has been corrected to match, and tomorrow's report will list withdrawn trades under "Since the last report".

Dashboard: https://anchorline-capital-theta.vercel.app/karthik
Paper trading only. No real money.`;
const r = await sendMail(db, { to: getEnv().reportTo, subject: "Correction to today's report: 4 of the 8 planned trades withdrawn before the open", text, kind: "amendment" } as never);
console.log("sent:", r.sent, "|", r.note);
await db.close();
