import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { check, cmp, versionsOf } from "./dependency-floors.mjs";

const root = path.resolve(import.meta.dirname, "..");
const cfg = JSON.parse(readFileSync(path.join(import.meta.dirname, "dependency-floors.json"), "utf8"));

test("cmp orders semver", () => {
  assert.ok(cmp("7.5.24", "8.0.2") < 0);
  assert.ok(cmp("8.0.2", "8.0.2") === 0);
  assert.ok(cmp("8.10.0", "8.2.1") > 0);
});

test("check finds nested vulnerable copies and passes fixed ones", () => {
  const lock = { packages: { "node_modules/tar": { version: "8.2.1" }, "node_modules/x/node_modules/tar": { version: "7.5.24" }, "node_modules/tarball": { version: "1.0.0" } } };
  assert.deepEqual(versionsOf(lock, "tar").map(([p]) => p), ["node_modules/tar", "node_modules/x/node_modules/tar"]);
  assert.deepEqual(check(lock, { tar: { min: "8.0.2" } }), ["node_modules/x/node_modules/tar@7.5.24 < 8.0.2"]);
});

test("committed lockfiles meet every floor", () => {
  for (const f of cfg.lockfiles) {
    const lock = JSON.parse(readFileSync(path.join(root, f), "utf8"));
    for (const name of Object.keys(cfg.floors)) assert.ok(versionsOf(lock, name).length > 0, `${f} has ${name}`);
    assert.deepEqual(check(lock, cfg.floors), [], f);
  }
});

test("ui override pins tar to the fixed major", () => {
  const pkg = JSON.parse(readFileSync(path.join(root, "ui/package.json"), "utf8"));
  assert.equal(pkg.overrides?.["@mapbox/node-pre-gyp"]?.tar, "^8.0.2");
});
