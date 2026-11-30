/**
 * External validation of the managed database quota: five per organization.
 * Runs against a disposable install, in the same stack as
 * scripts/audit-validation.mjs, which exports AUDIT_COOKIE.
 *
 * The first five creations must be accepted and the sixth refused before any
 * row or worker job exists. Provisioning is never awaited: that would pull
 * five Postgres images for a check that only cares about the creation
 * responses. Every database row this script manages to create is removed
 * again, best effort, at the end.
 */

const rawBase = process.env.INSTALLER_URL;
if (!rawBase) {
  console.error("INSTALLER_URL is not set");
  process.exit(1);
}

const cookie = process.env.AUDIT_COOKIE;
if (!cookie) {
  console.error("AUDIT_COOKIE is not set");
  process.exit(1);
}

const base = rawBase.replace(/\/+$/, "");
const QUOTA = 5;
const stamp = Date.now();
const prefix = `audit-db-${stamp}`;

const results = [];
const skipped = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

function skip(name, detail) {
  skipped.push({ name, detail });
  console.log(`SKIP ${name}: ${detail}`);
}

function authHeaders() {
  return { "content-type": "application/json", origin: base, cookie };
}

async function send(path, init) {
  try {
    const response = await fetch(`${base}${path}`, init);
    const text = await response.text();
    let body = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    return { status: response.status, ok: response.ok, body };
  } catch (error) {
    return {
      status: 0,
      ok: false,
      body: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function describe(response) {
  return response.status === 0 ? "no response" : `status ${response.status}`;
}

// 1. The session must resolve to an organization before anything is created.
const organizationsResponse = await send("/api/auth/organization/list", {
  headers: { cookie },
});
const organizations = Array.isArray(organizationsResponse.body)
  ? organizationsResponse.body
  : (organizationsResponse.body?.organizations ?? []);
record(
  "the session belongs to an organization",
  organizationsResponse.ok && organizations.length > 0,
  organizationsResponse.ok
    ? `${organizations.length} organization(s)`
    : describe(organizationsResponse),
);

// 2. A project environment is the target of every database creation.
const projectsResponse = await send("/api/projects", { headers: { cookie } });
const projects = Array.isArray(projectsResponse.body?.projects)
  ? projectsResponse.body.projects
  : [];
const environment = projects.flatMap((project) => project.environments ?? [])[0];
const environmentId = environment?.id;
record(
  "the organization has a project environment",
  projectsResponse.ok && Boolean(environmentId),
  projectsResponse.ok
    ? environmentId
      ? `environment ${environmentId}`
      : "no environment returned"
    : describe(projectsResponse),
);

if (!environmentId) {
  console.error("cannot validate the database quota without an environment");
  const failed = results.filter((result) => !result.ok);
  console.error(`${failed.length} validation(s) failed`);
  process.exit(1);
}

// 3. Six sequential creations: the first five accepted, the sixth refused.
const createdIds = [];
const statuses = [];
for (let index = 0; index < QUOTA + 1; index += 1) {
  const expected = index < QUOTA ? 202 : 409;
  const name = `${prefix}-${index + 1}`;
  const response = await send("/api/databases", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ name, environmentId, version: "17" }),
  });

  statuses.push(response.status);
  if (response.status === 202 && typeof response.body?.id === "string") {
    createdIds.push(response.body.id);
  }

  record(
    `database creation ${index + 1} answers ${expected}`,
    response.status === expected,
    `answered ${response.status}${response.error ? ` (${response.error})` : ""}`,
  );

  if (index === QUOTA) {
    const detail =
      typeof response.body === "string" ? response.body : JSON.stringify(response.body ?? {});
    // The quota error names the cap ("already has 5 managed databases"); accept
    // any wording that points at a quota or limit.
    const mentionsCap = /quota|limit|maximum|already has|exceed/i.test(detail);
    record(
      "the refused creation names the quota",
      response.status === 409 && mentionsCap,
      detail.slice(0, 200),
    );
  }
}

record(
  "the quota accepts five and refuses the sixth",
  statuses.slice(0, QUOTA).every((status) => status === 202) && statuses[QUOTA] === 409,
  `statuses ${statuses.join(", ")}`,
);

// 4. Five rows exist while the databases are still provisioning. The list
//    endpoint is optional in this revision, so a missing route is skipped
//    rather than failed.
const listResponse = await send("/api/databases", { headers: { cookie } });
let rows = null;
if (listResponse.ok) {
  if (Array.isArray(listResponse.body)) rows = listResponse.body;
  else if (Array.isArray(listResponse.body?.databases)) rows = listResponse.body.databases;
}

if (!listResponse.ok) {
  skip(
    "the organization lists five database rows",
    `GET /api/databases answered ${describe(listResponse)}`,
  );
} else if (!rows) {
  skip("the organization lists five database rows", "unexpected list response shape");
} else {
  record(
    "the organization lists five database rows",
    rows.length === QUOTA,
    `${rows.length} row(s)`,
  );
}

// 5. Remove what was created and has not finished provisioning. The row stays
//    until the worker completes the removal, which is expected here.
const statusById = new Map();
for (const row of rows ?? []) {
  if (row && typeof row.id === "string") statusById.set(row.id, row.status);
}

const removable = createdIds.filter((id) => statusById.get(id) !== "running");
let removed = 0;
for (const id of removable) {
  const response = await send(`/api/databases/${id}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (response.ok) removed += 1;
}
if (createdIds.length > 0) {
  console.log(
    `INFO cleanup: ${removed} of ${removable.length} removal(s) accepted (${createdIds.length} created)`,
  );
}

const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.error(`${failed.length} validation(s) failed`);
  process.exit(1);
}
console.log("all validations passed");
