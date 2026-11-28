#!/usr/bin/env node
// Ingest an official, versioned MITRE ATT&CK Enterprise STIX 2.1 bundle into a compact index.
//
//   node bench/attack/ingest.mjs                     # version pinned in attack.lock.json
//   node bench/attack/ingest.mjs --version 20.1 --update-lock   # adopt a new release, then review the diff
//   node bench/attack/ingest.mjs --file bundle.json --version 20.1   # offline, from a local copy
//   node bench/attack/ingest.mjs --version 20.0 --compare             # side index for diff.mjs; lock untouched
//
// Source: https://github.com/mitre-attack/attack-stix-data (read-only HTTPS download, no auth).
// The bundle's sha256 must match the lock unless --update-lock is given. The index records
// provenance (source URL, sha256, ATT&CK version, collection modified time, ingest time).
// ATT&CK® is © The MITRE Corporation, used under its royalty-free license with attribution.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import path from "node:path";

const here = import.meta.dirname;
const LOCK = path.join(here, "attack.lock.json");
const DATA = path.join(here, "data");
const urlFor = (v) => `https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack-${v}.json`;

const extId = (o) => o.external_references?.find((r) => r.source_name === "mitre-attack")?.external_id ?? null;

/** Normalize a STIX bundle into the index shape. Pure, so tests can feed fixtures. */
export function normalize(bundle, provenance) {
  const objs = bundle.objects ?? [];
  const byStix = new Map(objs.map((o) => [o.id, o]));
  const collection = objs.find((o) => o.type === "x-mitre-collection");
  const version = collection?.x_mitre_version ?? provenance.version;
  if (provenance.version && version !== provenance.version) {
    throw new Error(`bundle declares ATT&CK ${version}, expected ${provenance.version}`);
  }

  const tactics = {};
  for (const o of objs.filter((o) => o.type === "x-mitre-tactic" && !o.revoked && !o.x_mitre_deprecated)) {
    tactics[o.x_mitre_shortname] = { id: extId(o), name: o.name };
  }

  const techniques = {};
  for (const o of objs.filter((o) => o.type === "attack-pattern")) {
    const id = extId(o);
    if (!id) continue;
    techniques[id] = {
      name: o.name,
      sub: Boolean(o.x_mitre_is_subtechnique),
      parent: o.x_mitre_is_subtechnique ? id.split(".")[0] : null,
      tactics: (o.kill_chain_phases ?? []).filter((k) => k.kill_chain_name === "mitre-attack").map((k) => k.phase_name),
      platforms: o.x_mitre_platforms ?? [],
      revoked: Boolean(o.revoked),
      deprecated: Boolean(o.x_mitre_deprecated),
      revokedBy: null,
      detections: [],
      mitigations: [],
    };
  }

  const mitigations = {};
  const detectionStrategies = {};
  for (const o of objs) {
    if (o.type === "course-of-action" && /^M\d{4}$/.test(extId(o) ?? "") && !o.revoked && !o.x_mitre_deprecated) {
      mitigations[extId(o)] = { name: o.name };
    }
    if (o.type === "x-mitre-detection-strategy" && !o.revoked && !o.x_mitre_deprecated) {
      detectionStrategies[extId(o)] = { name: o.name, analytics: (o.x_mitre_analytic_refs ?? []).map((r) => extId(byStix.get(r) ?? {})).filter(Boolean) };
    }
  }

  for (const r of objs.filter((o) => o.type === "relationship" && !o.revoked && !o.x_mitre_deprecated)) {
    const src = byStix.get(r.source_ref);
    const tgt = byStix.get(r.target_ref);
    const t = techniques[extId(tgt ?? {})];
    if (!src || !tgt) continue;
    if (r.relationship_type === "mitigates" && t && mitigations[extId(src)]) t.mitigations.push(extId(src));
    if (r.relationship_type === "detects" && t && detectionStrategies[extId(src)]) t.detections.push(extId(src));
    if (r.relationship_type === "revoked-by" && src.type === "attack-pattern" && techniques[extId(src)]) {
      techniques[extId(src)].revokedBy = extId(tgt);
    }
  }
  for (const t of Object.values(techniques)) {
    t.mitigations = [...new Set(t.mitigations)].sort();
    t.detections = [...new Set(t.detections)].sort();
  }

  return {
    attribution: "MITRE ATT&CK® Enterprise, © The MITRE Corporation. Used under the ATT&CK Terms of Use.",
    provenance: { ...provenance, version, collectionModified: collection?.modified ?? null },
    tactics,
    techniques,
    mitigations,
    detectionStrategies,
  };
}

async function main() {
  const { values } = parseArgs({
    options: { version: { type: "string" }, file: { type: "string" }, "update-lock": { type: "boolean", default: false }, compare: { type: "boolean", default: false } },
  });
  const lock = JSON.parse(await readFile(LOCK, "utf8"));
  const version = values.version ?? lock.version;
  const source = values.file ? path.resolve(values.file) : urlFor(version);

  let raw;
  if (values.file) raw = await readFile(source);
  else {
    const res = await fetch(source, { redirect: "follow" });
    if (!res.ok) throw new Error(`download failed ${res.status} for ${source}`);
    raw = Buffer.from(await res.arrayBuffer());
  }
  const sha256 = createHash("sha256").update(raw).digest("hex");
  if (values.compare) {
    if (version === lock.version) throw new Error("--compare is for a version other than the locked one");
    console.log(`compare-only ingest of ${version}: sha256 ${sha256} (not locked; do not score against it)`);
  } else if (!values["update-lock"]) {
    if (version !== lock.version) throw new Error(`version ${version} is not the locked ${lock.version}; pass --update-lock to adopt it`);
    if (sha256 !== lock.sha256) throw new Error(`sha256 mismatch for ATT&CK ${version}: got ${sha256}, lock has ${lock.sha256}`);
  }

  const index = normalize(JSON.parse(raw.toString("utf8")), {
    version,
    sourceUrl: urlFor(version),
    sha256,
    ingestedAt: new Date().toISOString(),
  });
  await mkdir(DATA, { recursive: true });
  const out = path.join(DATA, `enterprise-attack-${version}.index.json`);
  await writeFile(out, JSON.stringify(index));
  if (values["update-lock"]) {
    await writeFile(LOCK, JSON.stringify({ domain: "enterprise-attack", version, sha256, sourceUrl: urlFor(version), index: path.basename(out) }, null, 2) + "\n");
  }
  const n = Object.keys(index.techniques).length;
  console.log(`ATT&CK ${version}: ${n} techniques, ${Object.keys(index.mitigations).length} mitigations, ${Object.keys(index.detectionStrategies).length} detection strategies -> ${path.relative(process.cwd(), out)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
