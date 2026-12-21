import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const required = [
  "feat",
  "fix",
  "perf",
  "revert",
  "test",
  "docs",
  "chore",
  "refactor",
  "style",
  "build",
  "ci",
];

function config(overrides = {}) {
  return {
    "release-type": "node",
    "changelog-path": "CHANGELOG.md",
    "changelog-sections": required.map((type) => ({
      type,
      section: type,
      hidden: false,
    })),
    packages: { ".": {} },
    ...overrides,
  };
}

function run(value) {
  const dir = mkdtempSync(join(tmpdir(), "release-config-"));
  const file = join(dir, "config.json");
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return execFileSync(process.execPath, ["scripts/check-release-config.mjs", file], {
    encoding: "utf8",
  });
}

test("accepts a config with every section", () => {
  assert.match(run(config()), /release config OK/);
});

test("rejects a missing section", () => {
  const sections = required.slice(1).map((type) => ({ type, section: type, hidden: false }));
  assert.throws(
    () => run(config({ "changelog-sections": sections })),
    /missing changelog sections/,
  );
});

test("rejects sections that are not an array", () => {
  assert.throws(
    () => run(config({ "changelog-sections": { feat: true } })),
    /must define changelog-sections as an array/,
  );
});

test("rejects a duplicate type", () => {
  const sections = required.map((type) => ({ type, section: type, hidden: false }));
  sections.push({ type: "feat", section: "Again", hidden: false });
  assert.throws(
    () => run(config({ "changelog-sections": sections })),
    /duplicate changelog section type/,
  );
});

test("rejects a section without a title", () => {
  const sections = required.map((type) => ({ type, hidden: false }));
  assert.throws(
    () => run(config({ "changelog-sections": sections })),
    /section must be a non-empty string/,
  );
});

test("rejects a config without the root package", () => {
  assert.throws(() => run(config({ packages: {} })), /must define a "." package/);
});

test("rejects an invalid hidden flag", () => {
  const sections = required.map((type) => ({ type, section: type, hidden: "false" }));
  assert.throws(
    () => run(config({ "changelog-sections": sections })),
    /hidden must be true or false/,
  );
});

test("rejects a non-object section", () => {
  const sections = required.map((type) => ({ type, section: type, hidden: false }));
  sections.push(null);
  assert.throws(() => run(config({ "changelog-sections": sections })), /must be an object/);
});

test("rejects a section without a type", () => {
  const sections = required.map((type) => ({ section: type, hidden: false }));
  assert.throws(
    () => run(config({ "changelog-sections": sections })),
    /type must be a non-empty string/,
  );
});

test("rejects an empty section type", () => {
  const sections = required.map((type) => ({
    type: type === "feat" ? "" : type,
    section: type,
    hidden: false,
  }));
  assert.throws(
    () => run(config({ "changelog-sections": sections })),
    /type must be a non-empty string/,
  );
});

test("rejects invalid JSON", () => {
  assert.throws(() => run("{ not json"), /cannot read/);
});
