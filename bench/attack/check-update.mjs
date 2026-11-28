#!/usr/bin/env node
// Read-only check for a newer official ATT&CK Enterprise release than the locked one.
// Exit 0 always; prints a GitHub Actions notice when an update exists so CI surfaces it
// without blocking. Adopting an update is a reviewed change:
//   node bench/attack/ingest.mjs --version <new> --update-lock
//   node bench/attack/diff.mjs <old> <new>        # what changed, which suite mappings need re-review
import { readFile } from "node:fs/promises";
import path from "node:path";

const INDEX = "https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/index.json";
const lock = JSON.parse(await readFile(path.join(import.meta.dirname, "attack.lock.json"), "utf8"));
const cmp = (a, b) => a.split(".").map(Number).reduce((r, x, i) => r || x - (b.split(".").map(Number)[i] ?? 0), 0);

const res = await fetch(INDEX);
if (!res.ok) {
  console.log(`::warning::could not read ATT&CK release index (${res.status})`);
  process.exit(0);
}
const enterprise = (await res.json()).collections.find((c) => c.name === "Enterprise ATT&CK");
const latest = enterprise.versions.map((v) => v.version).sort(cmp).at(-1);
if (cmp(latest, lock.version) > 0) console.log(`::notice title=ATT&CK update::Enterprise ATT&CK ${latest} is available (locked ${lock.version}). Ingest, diff and re-review mappings.`);
else console.log(`ATT&CK lock ${lock.version} is current.`);
