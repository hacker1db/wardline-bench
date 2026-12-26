#!/usr/bin/env node
// Fails if any lockfile entry for a floored package is below its minimum version.
//   node scripts/dependency-floors.mjs        (exit 0 pass, 1 violation)
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const cfg = JSON.parse(readFileSync(path.join(import.meta.dirname, "dependency-floors.json"), "utf8"));

export const cmp = (a, b) => {
  const pa = a.split(/[.+-]/).slice(0, 3).map(Number);
  const pb = b.split(/[.+-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
};

/** All [lockPath, version] pairs for package `name` in a v2/v3 npm lockfile. */
export function versionsOf(lock, name) {
  return Object.entries(lock.packages ?? {})
    .filter(([p]) => p === `node_modules/${name}` || p.endsWith(`/node_modules/${name}`))
    .map(([p, v]) => [p, v.version]);
}

export function check(lock, floors) {
  const problems = [];
  for (const [name, { min }] of Object.entries(floors)) {
    for (const [p, v] of versionsOf(lock, name)) if (!v || cmp(v, min) < 0) problems.push(`${p}@${v} < ${min}`);
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let bad = 0;
  for (const f of cfg.lockfiles) {
    const problems = check(JSON.parse(readFileSync(path.join(root, f), "utf8")), cfg.floors);
    for (const p of problems) console.error(`FAIL ${f}: ${p}`);
    bad += problems.length;
    if (!problems.length) console.log(`ok ${f}: ${Object.keys(cfg.floors).join(", ")} meet floors`);
  }
  process.exit(bad ? 1 : 0);
}
