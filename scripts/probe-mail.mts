// Checks the mailbox: SMTP login, IMAP login, and a send-to-self round trip. Sends nothing to anyone else.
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
const { fetchNewMail } = await import("../src/lib/mail/transport");
const env = getEnv();
console.log("mailbox:", env.smtpUser, "| password length:", env.smtpPass.length);

const nodemailer = await import("nodemailer");
const transport = nodemailer.createTransport({ host: env.smtpHost, port: env.smtpPort, secure: env.smtpPort === 465, auth: { user: env.smtpUser, pass: env.smtpPass } });
try {
  await transport.verify();
  console.log("SMTP login: OK");
} catch (e) {
  console.log("SMTP login: FAIL", e instanceof Error ? e.message.slice(0, 200) : e);
  process.exit(1);
}
const marker = `pilot-selftest-${Date.now()}`;
const info = await transport.sendMail({ from: `"${env.mailFromName}" <${env.smtpUser}>`, to: env.smtpUser, subject: `Mailbox self-test ${marker}`, text: `This is a self-test of the Anchorline pilot mailbox. ${marker}` });
console.log("self-test sent:", info.messageId ? "yes" : "no");
transport.close();

let found = false;
for (let attempt = 0; attempt < 6 && !found; attempt++) {
  await new Promise((r) => setTimeout(r, 4000));
  try {
    const { mails, maxUid } = await fetchNewMail(null, 1);
    found = mails.some((m) => m.subject.includes(marker));
    console.log(`IMAP read attempt ${attempt + 1}: ${mails.length} message(s), highest uid ${maxUid}, self-test ${found ? "FOUND" : "not yet"}`);
  } catch (e) {
    console.log("IMAP: FAIL", e instanceof Error ? e.message.slice(0, 200) : e);
    break;
  }
}
console.log(found ? "MAIL ROUND TRIP: OK" : "MAIL ROUND TRIP: not confirmed");
