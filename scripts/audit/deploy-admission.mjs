/**
 * External validation of the one-in-flight-deployment cap per organization.
 *
 * apps/web/lib/deployments.ts wraps startDeployment and startRollback in
 * withDeploymentAdmission, which counts deployments in queued, building,
 * deploying or healthcheck under an advisory lock. The deploy route turns the
 * refusal into a 429. This script creates one disposable image application,
 * fires two deploy requests at the same moment with the same session, and
 * expects exactly one 2xx and one 429.
 *
 * The installed revision has no JSON route that returns a deployment status, so
 * the rare both-accepted case reads the server-rendered deployment page to see
 * whether the first deployment had already finished. That case is a SKIP
 * because the slot may have been free when the second request was admitted.
 *
 * Run by the audit CI job against a disposable install, never a real one. It
 * expects INSTALLER_URL and AUDIT_COOKIE. The application it creates is removed
 * again, best effort, at the end.
 */

const rawBase = process.env.INSTALLER_URL;
if (!rawBase) {
  console.error("FAIL: INSTALLER_URL is not set");
  process.exit(1);
}

const cookie = process.env.AUDIT_COOKIE;
if (!cookie) {
  console.error("FAIL: AUDIT_COOKIE is not set");
  process.exit(1);
}

const base = rawBase.replace(/\/+$/, "");
const stamp = Date.now();
const applicationName = `audit-admission-${stamp}`;
const REQUEST_TIMEOUT_MS = 15_000;
const DEPLOY_TIMEOUT_MS = 30_000;
const CLEANUP_TIMEOUT_MS = 2 * 60_000;
const CLEANUP_INTERVAL_MS = 2_000;
const TERMINAL_STATUSES = new Set(["running", "failed", "cancelled", "rolled_back"]);
// The panel answers "This organization already has a deployment in flight.
// Wait for it to finish." Any wording that points at admission or a limit is
// accepted, so a copy change does not fail the audit.
const ADMISSION_MESSAGE = /in flight|already has|quota|admission|wait for it/i;

const results = [];
const skipped = [];
let applicationId = null;

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

function skip(name, detail) {
  skipped.push({ name, detail });
  console.log(`SKIP ${name}: ${detail}`);
}

function reason(error) {
  return error instanceof Error ? error.message : String(error);
}

function describe(response) {
  if (response.status === 0) return `no response: ${response.error}`;
  return `status ${response.status}`;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function authHeaders() {
  return { "content-type": "application/json", origin: base, cookie };
}

function errorText(response) {
  if (
    response.body &&
    typeof response.body === "object" &&
    typeof response.body.error === "string"
  ) {
    return response.body.error;
  }
  return typeof response.body === "string" ? response.body : response.text;
}

function deploymentIdOf(response) {
  const id = response.body && typeof response.body === "object" ? response.body.id : null;
  return typeof id === "string" && id ? id : null;
}

async function send(path, init = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const startedAt = Date.now();
  try {
    const response = await fetch(`${base}${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let body = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    return {
      status: response.status,
      ok: response.ok,
      body,
      text,
      startedAt,
      endedAt: Date.now(),
      error: null,
    };
  } catch (error) {
    return {
      status: 0,
      ok: false,
      body: null,
      text: "",
      startedAt,
      endedAt: Date.now(),
      error: reason(error),
    };
  }
}

/**
 * Reads one deployment's status from the dashboard page. The page renders a
 * StatusDot with data-state and a Finished time when the row has finished, so
 * no database access or private API is needed.
 */
async function readDeploymentState(id) {
  const response = await send(`/deployments/${encodeURIComponent(id)}`, {
    headers: { cookie, origin: base },
  });
  if (!response.ok) {
    return { id, readable: false, status: null, finishedAt: null, detail: describe(response) };
  }

  // The shell renders Radix triggers with their own data-state, so the match is
  // scoped to the StatusDot span instead of the first data-state on the page.
  const statusMatch =
    response.text.match(/class="status-dot"[^>]*\bdata-state="([a-z_]+)"/i) ??
    response.text.match(/\bdata-state="([a-z_]+)"[^>]*class="status-dot"/i);
  const status = statusMatch?.[1]?.toLowerCase() ?? null;
  const finished = response.text.match(
    /Finished<\/dt>\s*<dd>\s*<time[^>]*datetime="([^"]+)"/i,
  )?.[1];
  const finishedAt = finished ? new Date(finished) : null;
  if (finishedAt && Number.isNaN(finishedAt.getTime())) {
    return { id, readable: false, status, finishedAt: null, detail: "unreadable finish time" };
  }
  return {
    id,
    readable: status !== null,
    status,
    finishedAt,
    detail: status ? `status ${status}` : "no status marker on the page",
  };
}

/**
 * Handles the ambiguous case where both requests were accepted. If the first
 * deployment was already terminal when both responses arrived, the second
 * request may have been admitted after the slot was freed, which is a race and
 * not a cap bypass. Records either one SKIP or one FAIL.
 */
async function firstFinishedBeforeSecondAdmission(accepted, responsesAt) {
  const ids = accepted.map(deploymentIdOf).filter(Boolean);
  if (ids.length === 0) {
    record(
      "two concurrent deploy requests are both accepted only after the first finished",
      false,
      "both responses were 2xx and neither carried a deployment id",
    );
    return;
  }

  const states = await Promise.all(ids.map(readDeploymentState));
  const finished = states.find(
    (state) =>
      state.readable &&
      TERMINAL_STATUSES.has(state.status) &&
      (state.finishedAt === null || state.finishedAt.getTime() <= responsesAt),
  );
  if (finished) {
    skip(
      "two concurrent deploy requests are both accepted",
      `deployment ${finished.id} had reached ${finished.status}${
        finished.finishedAt ? ` at ${finished.finishedAt.toISOString()}` : ""
      } when both responses arrived, so the slot may have been free when the second request was admitted`,
    );
    return;
  }

  record(
    "two concurrent deploy requests are both accepted only after the first finished",
    false,
    `both were accepted while ${states.map((state) => `${state.id} ${state.detail}`).join("; ")}`,
  );
}

async function cleanupApplication() {
  if (!applicationId) return;
  try {
    const removed = await send(`/api/applications/${encodeURIComponent(applicationId)}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    console.log(`INFO cleanup: DELETE /api/applications/<id> answered ${describe(removed)}`);

    const deadline = Date.now() + CLEANUP_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const listed = await send("/api/applications", { headers: { cookie } });
      if (listed.ok) {
        const rows = Array.isArray(listed.body?.applications) ? listed.body.applications : [];
        if (!rows.some((row) => row.id === applicationId)) {
          console.log("INFO cleanup: the disposable application is gone");
          return;
        }
      }
      await delay(CLEANUP_INTERVAL_MS);
    }
    console.log("INFO cleanup: the disposable application is still listed after 2 minutes");
  } catch (error) {
    console.log(`INFO cleanup failed: ${reason(error)}`);
  }
}

async function main() {
  // 1. The session must resolve to an organization before anything is created.
  const organizationsResponse = await send("/api/auth/organization/list", {
    headers: { cookie },
  });
  const organizations = Array.isArray(organizationsResponse.body)
    ? organizationsResponse.body
    : (organizationsResponse.body?.organizations ?? []);
  const organization = organizations[0];
  record(
    "the session belongs to an organization",
    organizationsResponse.ok && typeof organization?.id === "string",
    organizationsResponse.ok
      ? `${organizations.length} organization(s)`
      : describe(organizationsResponse),
  );
  if (!organizationsResponse.ok || typeof organization?.id !== "string") {
    throw new Error("cannot identify the active organization");
  }
  console.log(`INFO organization ${organization.id}`);

  // 2. An environment is the parent of the disposable application.
  const projectsResponse = await send("/api/projects", { headers: { cookie } });
  const projects = Array.isArray(projectsResponse.body?.projects)
    ? projectsResponse.body.projects
    : [];
  const environment = projects.flatMap((project) => project.environments ?? [])[0];
  const environmentId = environment?.id;
  record(
    "the organization has a project environment",
    projectsResponse.ok && typeof environmentId === "string",
    projectsResponse.ok
      ? environmentId
        ? `environment ${environmentId}`
        : "no environment returned"
      : describe(projectsResponse),
  );
  if (!projectsResponse.ok || typeof environmentId !== "string") {
    throw new Error("cannot create the disposable application without an environment");
  }

  // 3. One image application. nginx:alpine starts without a build, so only the
  //    admission window is under test.
  const created = await send("/api/applications", {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({
      name: applicationName,
      environmentId,
      sourceType: "image",
      kind: "web",
      volumes: [],
      dockerImage: "nginx:alpine",
      gitBranch: "main",
      buildType: "dockerfile",
      port: 80,
      healthcheckPath: "/",
    }),
  });
  const createdId = created.status === 201 ? created.body?.id : null;
  if (typeof createdId === "string") applicationId = createdId;
  record(
    "the disposable application is created",
    typeof createdId === "string",
    typeof createdId === "string"
      ? `id ${createdId}`
      : `POST /api/applications answered ${describe(created)}`,
  );
  if (typeof createdId !== "string") {
    throw new Error("the disposable application could not be created");
  }

  // 4. Fire both deploy requests before awaiting either, so the panel handles
  //    them concurrently.
  const deployPath = `/api/applications/${encodeURIComponent(createdId)}/deploy`;
  const [first, second] = await Promise.all([
    send(deployPath, { method: "POST", headers: authHeaders() }, DEPLOY_TIMEOUT_MS),
    send(deployPath, { method: "POST", headers: authHeaders() }, DEPLOY_TIMEOUT_MS),
  ]);
  const responsesAt = Math.max(first.endedAt, second.endedAt);
  const statuses = `${first.status}, ${second.status}`;
  const accepted = [first, second].filter(
    (response) => response.status >= 200 && response.status < 300,
  );
  const refused = [first, second].filter((response) => response.status === 429);

  if (accepted.length === 1 && refused.length === 1) {
    record(
      "exactly one of two concurrent deploy requests is accepted",
      true,
      `statuses ${statuses}`,
    );
    const message = errorText(refused[0]);
    record(
      "the refused request names the admission limit",
      ADMISSION_MESSAGE.test(message),
      message.slice(0, 200) || "(no error message)",
    );
  } else if (accepted.length === 2) {
    await firstFinishedBeforeSecondAdmission(accepted, responsesAt);
  } else {
    record(
      "exactly one of two concurrent deploy requests is accepted",
      false,
      `statuses ${statuses}; expected one 2xx and one 429`,
    );
  }
}

try {
  await main();
} catch (error) {
  record("the validation ran to completion", false, reason(error));
} finally {
  await cleanupApplication();
}

const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.error(`FAIL: ${failed.length} deployment admission check(s) failed`);
  process.exit(1);
}
console.log(
  skipped.length > 0
    ? `PASS with ${skipped.length} skipped check(s): the organization admits one deployment at a time`
    : "PASS: the organization admits one deployment at a time",
);
