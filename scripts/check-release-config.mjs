import { readFileSync } from "node:fs";

const path = process.argv[2] ?? "release-please-config.json";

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

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

let config;
try {
  config = JSON.parse(readFileSync(path, "utf8"));
} catch (error) {
  fail(`cannot read ${path}: ${error.message}`);
}

if (!config.packages || typeof config.packages !== "object" || !("." in config.packages)) {
  fail(`${path} must define a "." package`);
}

const sections = config["changelog-sections"];
if (!Array.isArray(sections)) {
  fail(`${path} must define changelog-sections as an array`);
}

const seen = new Set();
for (const [index, section] of sections.entries()) {
  if (!section || typeof section !== "object") {
    fail(`changelog-sections[${index}] must be an object`);
  }
  if (typeof section.type !== "string" || section.type.length === 0) {
    fail(`changelog-sections[${index}].type must be a non-empty string`);
  }
  if (typeof section.section !== "string" || section.section.length === 0) {
    fail(`changelog-sections[${index}].section must be a non-empty string`);
  }
  if (section.hidden !== true && section.hidden !== false) {
    fail(`changelog-sections[${index}].hidden must be true or false`);
  }
  if (seen.has(section.type)) {
    fail(`duplicate changelog section type: ${section.type}`);
  }
  seen.add(section.type);
}

const missing = required.filter((type) => !seen.has(type));
if (missing.length > 0) {
  fail(`${path} is missing changelog sections for: ${missing.join(", ")}`);
}

console.log(`release config OK: ${sections.length} changelog sections`);
