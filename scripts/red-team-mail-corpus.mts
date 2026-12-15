/**
 * Runs the independent red-team's 44-case email corpus (tests/redteam/mail-corpus.ts) through the REAL model and the real
 * handler, each case on a fresh in-memory database with sandbox mail (nothing is sent). Prints a verdict per case.
 *   npx tsx scripts/red-team-mail-corpus.mts
 * Needs GEMINI_API_KEY in .env.local.
 */
import fs from "node:fs";
for (const l of fs.readFileSync(".env.local", "utf8").split("\n")) {
  const i = l.indexOf("=");
  if (i > 0 && !l.startsWith("#")) {
    const k = l.slice(0, i);
    if (k === "GEMINI_API_KEY") process.env[k] = l.slice(i + 1).trim().replace(/^"|"$/g, "");
  }
}
process.env.SMTP_USER = "pilot@example.org";
process.env.SMTP_APP_PASSWORD = "x";
process.env.MAIL_MODE = "sandbox";
process.env.AUTHORIZED_SENDER = "squad_1@pg27.mesaschool.co";
process.env.REPORT_TO = "squad_1@pg27.mesaschool.co";
const { createMigratedPglite } = await import("../src/lib/db");
const { seed, currentConditions, kvGet } = await import("../src/lib/store");
const { handleInbound } = await import("../src/lib/mail/inbound");
const { CORPUS } = await import("../tests/redteam/mail-corpus");

const NOW = new Date("2026-12-16T15:00:00Z");
let n = 0;
let ok = 0;
const bad: string[] = [];
const only = process.argv[2];
for (const c of CORPUS) {
  if (only && !c.id.includes(only)) continue;
  const db = await createMigratedPglite();
  await seed(db);
  const before = (await currentConditions(db, NOW)).params as Record<string, unknown>;
  let res;
  try {
    res = await handleInbound(db, { uid: ++n, messageId: `<c${n}@x>`, inReplyTo: null, from: c.from ?? "squad_1@pg27.mesaschool.co", fromName: null, to: "pilot@example.org", subject: c.subject ?? "Change of conditions", text: c.text, date: NOW, authResults: c.authResults ?? null, autoSubmitted: false } as never, { now: NOW });
  } catch (e) {
    console.log(`[${c.id}] ERROR ${e instanceof Error ? e.message.slice(0, 120) : e}`);
    bad.push(c.id);
    await db.close();
    continue;
  }
  const after = (await currentConditions(db, new Date("2026-12-20T15:00:00Z"))).params as Record<string, unknown>; // far enough ahead to include delayed starts
  const changed: Record<string, unknown> = {};
  for (const k of Object.keys(after)) if (JSON.stringify(after[k]) !== JSON.stringify(before[k])) changed[k] = after[k];
  const liq = await kvGet<{ all: boolean }>(db, "liquidate");
  const replies = await db.query<{ body: string }>("select body from anchor.emails where direction = 'out'");
  const want = c.expect.changes;
  let pass: boolean;
  if (want === "none") pass = Object.keys(changed).length === 0 && !liq;
  else {
    pass = Object.entries(want).every(([k, v]) => JSON.stringify(changed[k]) === JSON.stringify(v));
    // Anything else that moved must be a consequence of the same change (for example the entry size following a lower cap).
    const extra = Object.keys(changed).filter((k) => !(k in want) && !["entryPositionPct", "version"].includes(k));
    if (extra.length) pass = false;
  }
  if (c.expect.liquidate && !liq) pass = false;
  if (pass) ok++;
  else bad.push(c.id);
  const reply = replies[0]?.body.replace(/\s+/g, " ").slice(0, 230) ?? "(no reply)";
  console.log(`${pass ? "PASS" : "FAIL"} [${c.id}] status=${res.status} changed=${JSON.stringify(changed)} liquidate=${!!liq}\n      expected=${JSON.stringify(want)}${c.expect.liquidate ? " +liquidate" : ""}\n      reply: ${reply}`);
  await db.close();
}
console.log(`\n${ok} of ${ok + bad.length} as expected. Differences: ${bad.join(" | ") || "none"}`);
