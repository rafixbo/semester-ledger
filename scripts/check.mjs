#!/usr/bin/env node
// SemesterLedger repository check ("lint").
//
// With zero runtime dependencies there is no ESLint to run, so this script
// enforces the checks that matter for this codebase:
//   1. Every .js / .mjs file under src/, public/, test/, scripts/ parses
//      (node --check).
//   2. No TODO / FIXME markers are left in shipped code.
//   3. No secret-like patterns (private keys, cloud access keys, bearer
//      tokens, hard-coded password assignments) are committed.
// Prints a file count and exits non-zero on any failure.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const scanDirs = ["src", "public", "test", "scripts"];

const secretPatterns = [
  { name: "private key block", re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: "AWS access key id", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: "bearer token literal", re: /["'`]Bearer\s+[A-Za-z0-9._-]{16,}["'`]/ },
  { name: "hard-coded password assignment", re: /\bpassword\s*[:=]\s*["'][^"']{8,}["']/i },
  { name: "hard-coded api key assignment", re: /\bapi[_-]?key\s*[:=]\s*["'][^"']{8,}["']/i },
];

function collect(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out; // directory may not exist yet; that is not a failure
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === "node_modules") continue;
      collect(full, out);
    } else if (/\.(?:js|mjs)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const files = scanDirs.flatMap((d) => collect(join(root, d))).sort();
const failures = [];

for (const file of files) {
  const rel = relative(root, file);
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (err) {
    failures.push(`${rel}: syntax check failed\n${err.stderr?.toString() ?? err.message}`);
    continue;
  }
  if (file === fileURLToPath(import.meta.url)) continue; // this checker names the patterns it hunts
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (/\b(?:TODO|FIXME)\b/.test(line)) {
      failures.push(`${rel}:${i + 1}: leftover TODO/FIXME marker`);
    }
    for (const { name, re } of secretPatterns) {
      // The public demo seed credentials are documented, not a secret.
      if (/demo/i.test(line) && name.startsWith("hard-coded")) continue;
      // Test fixtures use throwaway example passwords against a temp DB.
      if (rel.startsWith("test/") && name.startsWith("hard-coded")) continue;
      if (re.test(line)) {
        failures.push(`${rel}:${i + 1}: possible secret (${name})`);
      }
    }
  });
}

console.log(`check: scanned ${files.length} JavaScript file(s) under ${scanDirs.join(", ")}`);
if (failures.length > 0) {
  console.error(`check: ${failures.length} problem(s) found:`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log("check: all files parse, no TODO/FIXME markers, no secret-like patterns. OK");
