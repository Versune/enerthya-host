import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SERVICE_TEMPLATES } from "../packages/core/src/templates.ts";

/**
 * Writes the catalog the CDN publishes at /enerthya-host/templates. The source
 * of truth is SERVICE_TEMPLATES; this file is generated and checked in so the
 * CDN can fetch one document instead of running the app's build.
 */
const out = process.argv[2] ?? "catalog";
await mkdir(out, { recursive: true });
const catalog = { version: 1, templates: SERVICE_TEMPLATES };
await writeFile(join(out, "templates.json"), `${JSON.stringify(catalog, null, 2)}\n`);
console.log(`wrote ${join(out, "templates.json")} (${SERVICE_TEMPLATES.length} templates)`);
