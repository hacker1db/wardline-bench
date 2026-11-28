#!/usr/bin/env node
// Compare two ingested ATT&CK indexes and show which suite mappings must be re-reviewed.
//   node bench/attack/diff.mjs 20.0 20.1 [--suite path] [--write]
// --write migrates the suite's mappings in place (revoked-by followed, changed ones set to
// status "proposed", datasetVersion bumped). Review the result before committing.
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { defaultSuite } from "../suite.mjs";
import { diffIndexes, loadIndex, migrateMappings } from "./model.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { suite: { type: "string" }, write: { type: "boolean", default: false } } });
const [from, to] = positionals;
if (!from || !to) {
  console.error("usage: diff.mjs <fromVersion> <toVersion> [--suite path] [--write]");
  process.exit(2);
}
const oldIdx = loadIndex(from);
const newIdx = loadIndex(to);
const d = diffIndexes(oldIdx, newIdx);
console.log(`ATT&CK ${d.from} -> ${d.to}: +${d.added.length} added, ${d.removed.length} removed, ${d.revoked.length} revoked, ${d.deprecated.length} deprecated, ${d.renamed.length} renamed, ${d.tacticsChanged.length} tactic changes`);

const file = values.suite ?? defaultSuite();
const suite = JSON.parse(await readFile(file, "utf8"));
let total = 0;
for (const t of suite.tasks.filter((x) => x.attack)) {
  const { mappings, changes } = migrateMappings(t.attack.mappings, newIdx);
  for (const c of changes) console.log(`  ${t.id}/${c.id}: ${c.from} -> ${c.to}: ${c.reasons.join("; ")}`);
  total += changes.length;
  if (values.write) {
    t.attack.mappings = mappings;
    const exp = t.fields?.attack_techniques?.expected;
    if (exp) t.fields.attack_techniques.expected = exp.map((id) => newIdx.techniques[id]?.revokedBy ?? id);
  }
}
if (values.write) {
  suite.attackDataset = { domain: "enterprise-attack", version: newIdx.provenance.version, sha256: newIdx.provenance.sha256 };
  await writeFile(file, JSON.stringify(suite, null, 2) + "\n");
}
console.log(`${total} mapping(s) need re-review${values.write ? " (written as proposed)" : ""}`);
