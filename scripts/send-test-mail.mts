// Sends ONE plain test message from the pilot mailbox to the committee address (the only address the system may mail).
import fs from "node:fs";

const WANT = ["SMTP_USER", "SMTP_APP_PASSWORD"];
for (const line of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const i = line.indexOf("=");
  if (i > 0 && !line.startsWith("#")) {
    const k = line.slice(0, i);
    if (WANT.includes(k)) process.env[k] = line.slice(i + 1).trim().replace(/^"|"$/g, "");
  }
}
const { getEnv } = await import("../src/lib/env");
const env = getEnv();
const to = env.reportTo;
if (to !== "squad_1@pg27.mesaschool.co") throw new Error("Refusing: the committee address is not the expected one.");
const nodemailer = await import("nodemailer");
const t = nodemailer.createTransport({ host: env.smtpHost, port: env.smtpPort, secure: env.smtpPort === 465, auth: { user: env.smtpUser, pass: env.smtpPass } });
const info = await t.sendMail({
  from: `"${env.mailFromName}" <${env.smtpUser}>`,
  to,
  subject: "Anchorline pilot desk: mailbox test (no action needed)",
  text: "This is a one-off test from the Anchorline pilot desk to check that mail reaches the committee inbox and not the spam folder.\n\nThe real daily report will arrive each evening before the US open from this same address. If this message landed in Spam, please mark it as 'Not spam' so the reports are not filtered.\n\nNo reply is needed. Paper trading only.",
});
console.log("sent to", to, "| accepted:", info.accepted.length, "| rejected:", info.rejected.length);
t.close();
