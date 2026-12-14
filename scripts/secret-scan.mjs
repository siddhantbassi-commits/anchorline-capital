#!/usr/bin/env node
/**
 * Secret scan: fails (exit 1) when a tracked file contains something that looks like a real credential.
 *
 *   node scripts/secret-scan.mjs                 scan files tracked by git (falls back to walking the folder)
 *   node scripts/secret-scan.mjs --root <dir>    walk <dir> instead (used by the tests)
 *
 * Findings print as path:line and the rule; the secret itself is never printed in full.
 * Put `secret-scan:ignore` on a line to allow it deliberately.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PLACEHOLDER = /^(?:$|<.*|\$.*|\{.*|\[.*|\*+|x{3,}.*|your[\w-]*.*|change[-_ ]?me.*|replace.*|example.*|dummy.*|placeholder.*|fake.*|test.*|redacted.*|process\.env.*|secrets?\..*|\.\.\..*|todo.*|none|null|undefined|empty|password|pass|pw|postgres|secret|abcd ?efgh.*)$/i;

/** Values that are obviously not real: short (1 to 6 characters once spaces are removed), or a known placeholder shape. */
export const isPlaceholder = (v) => {
  const t = v.trim().replace(/^["'`]+|["'`,;)\]}]+$/g, "").trim();
  return t.replace(/\s+/g, "").length <= 6 || PLACEHOLDER.test(t);
};

/** Hosts whose credentials can never be real (reserved example domains, the local machine). */
const HARMLESS_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\]|(?:[\w-]+\.)*example\.(?:com|org|net))$/i;

const ASSIGNED = String.raw`[ \t]*[=:][ \t]*(?:"([^"\n]*)"|'([^'\n]*)'|`+"`([^`\n]*)`"+String.raw`|([^\s#]+))`;
const valueOf = (m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";

/** Each rule: name, regex (with the g flag), and an optional `allow(match)` that returns true for harmless matches. */
export const RULES = [
  { name: "Google API key (AIza...)", re: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35,}/g },
  { name: "Google key (AQ.A... style, 40+ chars)", re: /(?<![A-Za-z0-9_-])AQ\.A[0-9A-Za-z_-]{36,}/g },
  { name: "Secret key (sk-...)", re: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/g },
  { name: "Private key block", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g },
  { name: "SMTP_APP_PASSWORD with a value", re: new RegExp("SMTP_APP_PASSWORD" + ASSIGNED, "g"), allow: (m) => isPlaceholder(valueOf(m)) },
  { name: "GEMINI_API_KEY with a value", re: new RegExp("GEMINI_API_KEY" + ASSIGNED, "g"), allow: (m) => isPlaceholder(valueOf(m)) },
  { name: "JWT / Supabase key (eyJ...)", re: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  {
    name: "Database URL containing a password",
    re: /postgres(?:ql)?:\/\/[^\s:@/'"`]+:([^\s@/'"`]+)@([^\s/'"`:?]+)/gi,
    allow: (m) => isPlaceholder(m[1] ?? "") || HARMLESS_HOST.test(m[2] ?? ""),
  },
];

/** Scan one file's text. Returns [{ file, line, rule, excerpt }]. */
export function scanText(file, text) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.length > 20000 || line.includes("secret-scan:ignore")) return;
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      for (const m of line.matchAll(rule.re)) {
        if (rule.allow?.(m)) continue;
        findings.push({ file, line: i + 1, rule: rule.name, excerpt: `${m[0].slice(0, 6)}...(${m[0].length} chars)` });
      }
    }
  });
  return findings;
}

const SKIP_DIRS = new Set([".git", "node_modules", ".next", ".vercel", "coverage", "test-results", "playwright-report", ".tmp"]);
const SKIP_FILES = new Set(["package-lock.json", "tsconfig.tsbuildinfo"]);
const BINARY_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf", ".xlsx", ".xls", ".zip", ".gz", ".woff", ".woff2", ".ttf", ".eot", ".mp4", ".mov", ".docx", ".pptx"]);
const MAX_BYTES = 2 * 1024 * 1024;

const isEnvFile = (name) => name === ".env" || (name.startsWith(".env.") && name !== ".env.example");

function walk(root, rel = "") {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) out.push(...walk(root, r));
    } else if (e.isFile() && !isEnvFile(e.name)) {
      out.push(r);
    }
  }
  return out;
}

/** Files to scan, relative to `root`: git-tracked when possible, else a walk that skips what .gitignore skips. */
export function listFiles(root, { useGit }) {
  if (useGit) {
    try {
      const out = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
      const files = out.split("\0").filter(Boolean);
      if (files.length > 0) return files.filter((f) => !isEnvFile(path.basename(f)));
    } catch {
      // not a git checkout: walk instead
    }
  }
  return walk(root);
}

export function scanFiles(root, files) {
  const findings = [];
  for (const f of files) {
    const base = path.basename(f);
    if (SKIP_FILES.has(base) || BINARY_EXT.has(path.extname(f).toLowerCase())) continue;
    const abs = path.join(root, f);
    let st;
    try {
      st = fs.statSync(abs);
    } catch {
      continue; // deleted but still listed
    }
    if (!st.isFile() || st.size > MAX_BYTES) continue;
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) continue; // binary
    findings.push(...scanText(f, buf.toString("utf8")));
  }
  return findings;
}

function main(argv) {
  const rootIdx = argv.indexOf("--root");
  const root = path.resolve(rootIdx >= 0 ? (argv[rootIdx + 1] ?? ".") : ".");
  const files = listFiles(root, { useGit: rootIdx < 0 });
  const findings = scanFiles(root, files);
  if (findings.length === 0) {
    console.log(`secret-scan: ${files.length} files scanned, nothing suspicious found.`);
    return 0;
  }
  console.error(`secret-scan: ${findings.length} possible secret(s) found:`);
  for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.rule}  ${f.excerpt}`);
  console.error("Remove the value (use an environment variable), rotate it if it was ever real, or add `secret-scan:ignore` to a harmless line.");
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
