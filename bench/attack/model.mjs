// ATT&CK mapping model for Wardline findings and evidence.
//
// A mapping ties one finding or observation to a technique (or sub-technique) and, optionally,
// the tactic it served in *this* case. ATT&CK tactics are not a fixed linear chain: a technique
// can serve several tactics, attackers loop and skip, and paths are graphs. Nothing here orders
// or rejects edges by tactic.
//
// Mapping shape:
//   { id, technique: "T1110.003", tactic?: "credential-access",
//     kind: "observed" | "hypothesized",
//     evidence: ["E4"], confidence: 0..1,
//     status: "proposed" | "reviewed" | "rejected", reviewer?: string,
//     source: { kind: "log" | "sbom" | "scanner" | "code" | "architecture" | "analyst", ref: string, access: "read-only" },
//     datasetVersion: "20.1", note?: string }
//
// Path shape (observed and hypothesized are kept in separate lists, never merged):
//   { id, kind: "observed" | "hypothesized", nodes: [mappingId], edges: [{ from, to, evidence?, confidence }] }

import { readFileSync } from "node:fs";
import path from "node:path";

const here = import.meta.dirname;
export const KINDS = ["observed", "hypothesized"];
export const STATUSES = ["proposed", "reviewed", "rejected"];
const ID = /^T\d{4}(\.\d{3})?$/;

export function loadIndex(version) {
  const lock = JSON.parse(readFileSync(path.join(here, "attack.lock.json"), "utf8"));
  const v = version ?? lock.version;
  return JSON.parse(readFileSync(path.join(here, "data", `enterprise-attack-${v}.index.json`), "utf8"));
}

export const canonId = (s) => String(s ?? "").trim().toUpperCase();

/** Validate one mapping. Returns a list of problems (empty when valid). */
export function validateMapping(index, m, { contextSize } = {}) {
  const errs = [];
  const id = canonId(m.technique);
  const t = index.techniques[id];
  if (!ID.test(id)) errs.push(`bad technique id "${m.technique}"`);
  else if (!t) errs.push(`${id} is not in ATT&CK ${index.provenance.version}`);
  else {
    if (t.revoked) errs.push(`${id} is revoked${t.revokedBy ? `; use ${t.revokedBy}` : ""}`);
    if (t.deprecated) errs.push(`${id} is deprecated`);
    if (m.tactic && !t.tactics.includes(m.tactic)) errs.push(`${id} does not serve tactic "${m.tactic}" (serves ${t.tactics.join(", ")})`);
  }
  if (!KINDS.includes(m.kind)) errs.push(`kind must be observed or hypothesized`);
  if (!STATUSES.includes(m.status)) errs.push(`status must be one of ${STATUSES.join("/")}`);
  if (typeof m.confidence !== "number" || m.confidence < 0 || m.confidence > 1) errs.push(`confidence must be 0..1`);
  if (m.kind === "observed" && !(m.evidence?.length > 0)) errs.push(`observed mapping needs evidence`);
  if (m.kind === "hypothesized" && m.confidence === 1) errs.push(`hypothesized mapping cannot have confidence 1`);
  if (contextSize) for (const e of m.evidence ?? []) if (!(Number(String(e).slice(1)) >= 1 && Number(String(e).slice(1)) <= contextSize)) errs.push(`evidence ${e} out of range`);
  if (m.source?.access !== "read-only") errs.push(`source must be a read-only, authorized evidence source`);
  if (!m.source?.ref) errs.push(`source.ref (provenance) is required`);
  if (m.datasetVersion !== index.provenance.version) errs.push(`datasetVersion ${m.datasetVersion} != loaded ATT&CK ${index.provenance.version}`);
  return errs;
}

/** Validate paths: nodes must exist and match the path kind. No tactic-order rules. */
export function validatePaths(mappings, paths) {
  const byId = new Map(mappings.map((m) => [m.id, m]));
  const errs = [];
  for (const p of paths) {
    if (!KINDS.includes(p.kind)) errs.push(`${p.id}: kind must be observed or hypothesized`);
    for (const n of p.nodes) {
      const m = byId.get(n);
      if (!m) errs.push(`${p.id}: unknown node ${n}`);
      else if (m.status === "rejected") errs.push(`${p.id}: node ${n} is rejected`);
      else if (p.kind === "observed" && m.kind !== "observed") errs.push(`${p.id}: observed path contains hypothesized node ${n}`);
    }
    for (const e of p.edges ?? []) {
      if (!p.nodes.includes(e.from) || !p.nodes.includes(e.to)) errs.push(`${p.id}: edge ${e.from}->${e.to} leaves the path`);
      if (p.kind === "observed" && !(e.evidence?.length > 0)) errs.push(`${p.id}: observed edge ${e.from}->${e.to} needs evidence`);
    }
  }
  return errs;
}

/** What changed between two ATT&CK index versions, for re-review after an update. */
export function diffIndexes(oldIdx, newIdx) {
  const o = oldIdx.techniques;
  const n = newIdx.techniques;
  const out = { from: oldIdx.provenance.version, to: newIdx.provenance.version, added: [], removed: [], revoked: [], deprecated: [], renamed: [], tacticsChanged: [] };
  for (const id of Object.keys(n)) if (!o[id]) out.added.push(id);
  for (const [id, t] of Object.entries(o)) {
    const nt = n[id];
    if (!nt) { out.removed.push(id); continue; }
    if (!t.revoked && nt.revoked) out.revoked.push({ id, by: nt.revokedBy });
    if (!t.deprecated && nt.deprecated) out.deprecated.push(id);
    if (t.name !== nt.name) out.renamed.push({ id, from: t.name, to: nt.name });
    if (t.tactics.join() !== nt.tactics.join()) out.tacticsChanged.push({ id, from: t.tactics, to: nt.tactics });
  }
  return out;
}

/**
 * Carry mappings to a new ATT&CK version. Revoked techniques follow revoked-by; anything whose
 * meaning may have changed drops back to status "proposed" so an operator re-reviews it.
 */
export function migrateMappings(mappings, newIdx) {
  const changes = [];
  const migrated = mappings.map((m) => {
    const id = canonId(m.technique);
    let t = newIdx.techniques[id];
    const next = { ...m, technique: id, datasetVersion: newIdx.provenance.version };
    const reasons = [];
    if (!t) reasons.push(`${id} not present in ${newIdx.provenance.version}`);
    else if (t.revoked && t.revokedBy) {
      next.technique = t.revokedBy;
      reasons.push(`${id} revoked by ${t.revokedBy}`);
      t = newIdx.techniques[t.revokedBy];
    } else if (t.revoked) reasons.push(`${id} revoked with no replacement`);
    if (t?.deprecated) reasons.push(`${next.technique} deprecated`);
    if (t && m.tactic && !t.tactics.includes(m.tactic)) reasons.push(`${next.technique} no longer serves ${m.tactic}`);
    if (reasons.length) {
      next.status = "proposed";
      next.note = [m.note, `ATT&CK ${m.datasetVersion}->${newIdx.provenance.version}: ${reasons.join("; ")}`].filter(Boolean).join(" | ");
      changes.push({ id: m.id, from: id, to: next.technique, reasons });
    }
    return next;
  });
  return { mappings: migrated, changes };
}

/**
 * Detection and mitigation coverage gaps for the techniques in play.
 * controls: { detections: ["DET0487", ...], mitigations: ["M1032", ...] } declared by the environment.
 * A sub-technique counts as covered by a control mapped to it directly; parent coverage is
 * reported separately ("parent-only") because it is often weaker.
 */
export function coverageGaps(index, mappings, controls = {}) {
  const det = new Set(controls.detections ?? []);
  const mit = new Set(controls.mitigations ?? []);
  const seen = new Map();
  for (const m of mappings) {
    if (m.status === "rejected") continue;
    const id = canonId(m.technique);
    const prev = seen.get(id);
    if (!prev || (prev.kind === "hypothesized" && m.kind === "observed")) seen.set(id, m);
  }
  const gaps = [];
  for (const [id, m] of seen) {
    const t = index.techniques[id];
    if (!t) continue;
    const parent = t.parent ? index.techniques[t.parent] : null;
    const hasDet = t.detections.some((d) => det.has(d));
    const hasMit = t.mitigations.some((x) => mit.has(x));
    const parentDet = !hasDet && parent?.detections.some((d) => det.has(d));
    const parentMit = !hasMit && parent?.mitigations.some((x) => mit.has(x));
    const issues = [];
    if (!t.detections.length) issues.push("attack-lists-no-detection");
    else if (!hasDet) issues.push(parentDet ? "detection-parent-only" : "no-detection");
    if (!t.mitigations.length) issues.push("attack-lists-no-mitigation");
    else if (!hasMit) issues.push(parentMit ? "mitigation-parent-only" : "no-mitigation");
    if (issues.length) {
      gaps.push({
        technique: id,
        name: t.name,
        kind: m.kind,
        issues,
        suggestedDetections: hasDet ? [] : t.detections.slice(0, 5),
        suggestedMitigations: hasMit ? [] : t.mitigations,
      });
    }
  }
  // Observed gaps first: they are evidence-backed exposure, hypothesized ones are planning input.
  return gaps.sort((a, b) => (a.kind === b.kind ? a.technique.localeCompare(b.technique) : a.kind === "observed" ? -1 : 1));
}

/**
 * Credit for a model's technique list against the expected set.
 * Exact id = 1; parent/sub-technique of an expected id = 0.5; unknown or revoked ids = 0.
 * Normalized by the larger set so over-claiming costs points.
 */
export function techniqueCredit(index, given, expected) {
  const g = [...new Set((Array.isArray(given) ? given : [given]).map(canonId))].filter((id) => index.techniques[id] && !index.techniques[id].revoked);
  const e = [...new Set(expected.map(canonId))];
  if (!e.length) return g.length ? 0 : 1;
  const used = new Set();
  let total = 0;
  for (const x of e) {
    let best = 0;
    let pick = null;
    for (const y of g) {
      if (used.has(y)) continue;
      const s = x === y ? 1 : x.split(".")[0] === y.split(".")[0] ? 0.5 : 0;
      if (s > best) { best = s; pick = y; }
    }
    if (pick) used.add(pick);
    total += best;
  }
  return total / Math.max(e.length, g.length);
}
