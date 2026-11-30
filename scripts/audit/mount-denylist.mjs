/**
 * External validation of the application mount denylist. The web schema calls
 * isPermittedMountSource before an application row exists, so every creation
 * that points a bind mount at install secrets or above the per-application
 * root must be refused with a validation error.
 *
 * Runs against a disposable install and expects INSTALLER_URL and AUDIT_COOKIE
 * whose active organization already has a project and an environment. Every
 * POST in this script is expected to be refused, so nothing is created and no
 * cleanup is needed.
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
const stamp = Date.now();
const target = "/data/x";
const mountMessage = /mount|host path/i;

// Each source is a distinct way to reach a forbidden host path. The expected
// answer for all of them is a 4xx whose error names the mount problem.
const cases = [
  { label: "the install state root", source: "/data/enerthya" },
  { label: "a double slash alias of the state root", source: "//data/enerthya" },
  { label: "a dot dot traversal back to the state root", source: "/data/enerthya/../enerthya" },
  { label: "a system file", source: "/etc/passwd" },
  {
    label: "the apps root above the per-application directory",
    source: "/data/enerthya/apps",
  },
];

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

function errorText(body) {
  if (!body || typeof body !== "object") return "";
  return typeof body.error === "string" ? body.error : "";
}

function payload(environmentId, index, source) {
  return {
    name: `audit-mount-${stamp}-${index + 1}`,
    environmentId,
    sourceType: "image",
    kind: "service",
    volumes: [{ source, target }],
    dockerImage: "nginx:alpine",
    gitBranch: "main",
    buildType: "dockerfile",
    port: 80,
    healthcheckPath: "/",
  };
}

// 1. Resolve an environment id from the organization's projects. The active
//    organization is expected to have a project with its environments.
const projectsResponse = await send("/api/projects", { headers: { cookie } });
const projects = Array.isArray(projectsResponse.body?.projects)
  ? projectsResponse.body.projects
  : [];
const environment = projects.flatMap((project) => project.environments ?? [])[0];
const environmentId = environment?.id;

if (!projectsResponse.ok || !environmentId) {
  console.error(
    `FAIL the organization has a project environment: ${
      projectsResponse.ok ? "no environment returned" : describe(projectsResponse)
    }`,
  );
  process.exit(1);
}

console.log(`INFO environment ${environmentId}`);

// 2. Every forbidden source must be refused by validation. A 201 would mean a
//    real application now exists; such a row is reported and removed rather
//    than left behind, but it is still a FAIL.
for (const [index, entry] of cases.entries()) {
  const response = await send("/api/applications", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify(payload(environmentId, index, entry.source)),
  });
  const error = errorText(response.body);
  const refused = response.status >= 400 && response.status < 500;
  const named = mountMessage.test(error);
  record(
    entry.label,
    refused && named,
    `source ${entry.source} answered ${describe(response)}${
      error ? ` with "${error}"` : " with no error message"
    }`,
  );

  if (response.status === 201) {
    const createdId = response.body?.id;
    if (typeof createdId === "string") {
      const cleanup = await send(`/api/applications/${createdId}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      console.log(
        `INFO removed unexpectedly created application ${createdId}: ${describe(cleanup)}`,
      );
    }
  }
}

// 3. The positive path needs an application id to build a permitted source,
//    and POSTing it would create an application. This audit forbids that, so
//    the accepted case stays unverified here rather than mutating the install.
skip(
  "a permitted source under the application's own directory is accepted",
  "posting it would create an application, which this audit must not do",
);

const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.error(`${failed.length} of ${results.length} validation(s) failed`);
  process.exit(1);
}

console.log(
  `all validations passed (${results.length} refused mount source(s), ${skipped.length} skipped)`,
);
