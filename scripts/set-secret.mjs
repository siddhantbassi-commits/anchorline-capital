// Stores one secret in .env.local from a hidden prompt (nothing is echoed or logged).
//   node scripts/set-secret.mjs ALPACA_KEY_ID
import fs from "node:fs";
import readline from "node:readline";

const name = process.argv[2];
if (!name || !/^[A-Z][A-Z0-9_]*$/.test(name)) { console.error("Usage: node scripts/set-secret.mjs NAME"); process.exit(1); }
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
rl._writeToOutput = (s) => { if (s.includes(`${name}:`)) process.stdout.write(s); };
rl.question(`${name}: `, (v) => {
  rl.close();
  const value = v.trim().replace(/^["']|["']$/g, "").replace(/\s+/g, name.includes("PASSWORD") ? "" : " ");
  if (!value) { console.error("\nNothing entered."); process.exit(1); }
  const file = ".env.local";
  const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n") : [];
  const needsQuote = /\s/.test(value);
  const line = `${name}=${needsQuote ? `"${value}"` : value}`;
  const i = lines.findIndex((l) => l.startsWith(`${name}=`));
  if (i >= 0) lines[i] = line; else lines.push(line);
  fs.writeFileSync(file, lines.filter((l, k, a) => !(l === "" && k === a.length - 1)).join("\n") + "\n", { mode: 0o600 });
  console.log(`\nSaved ${name} (${value.length} characters) to .env.local`);
});
