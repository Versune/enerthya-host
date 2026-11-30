/**
 * External validation of application teardown against an installed panel.
 *
 * The panel enqueues removal and the worker stops every container carrying the
 * enerthya.application label, deletes the row and republishes the proxy. This
 * script deploys nginx:alpine directly, so no build runs, then asks for
 * removal and watches the panel and the Docker runtime until all of it is
 * gone. Run by the audit CI job on a disposable install, never against a real
 * deployment.
 *
 * The application has no domain, so no generated proxy route exists to
 * observe. The panel row, the container label and panel readiness are the
 * externally visible teardown evidence.
 *
 * The installed revision has no GET /api/applications/<id>/deployments route,
 * so deployment status is read from the installed Postgres through the same
 * compose invocation the other audit scripts use. If a future panel exposes
 * the route, it is preferred and the Postgres fallback stays unused.
 */
import { execFileSync } from "node:child_process";

const DEPLOY_DEADLINE_MS = 5 * 60_000;
const TEARDOWN_DEADLINE_MS = 3 * 60_000;
const POLL_INTERVAL_MS = 5_000;
const COMPOSE = [
  "docker",
  "compose",
  "--env-file",
  "/data/enerthya/.env",
  "-f",
  "/data/enerthya/compose.yml",
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
const applicationName = `audit-teardown-${stamp}`;
const checks = [];

let applicationId = null;
let removalRequested = false;
let deploymentListAvailable = true;

function record(name, ok, detail) {
  checks.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asUuid(value, label) {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new Error(`${label} is missing or not a UUID: ${String(value)}`);
  }
  return value;
}

function run(command, args) {
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function docker(args) {
  return run("sudo", ["docker", ...args]);
}

function psql(sql) {
  return run("sudo", [
    ...COMPOSE,
    "exec",
    "-T",
    "postgres",
    "psql",
    "-U",
    "enerthya",
    "-d",
    "enerthya",
    "-tAc",
    sql,
  ]);
}

/** Container ids still carrying this application, running or not. */
function applicationContainerIds(id) {
  return docker(["ps", "-a", "--filter", `label=enerthya.application=${id}`, "--format", "{{.ID}}"])
    .split("\n")
    .map((value) => value.trim())
    .filter(Boolean);
}

async function request(path, options = {}) {
  try {
    const response = await fetch(`${base}${path}`, {
      ...options,
      headers: { cookie, origin: base, ...options.headers },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    let body = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { status: response.status, ok: response.ok, body, text };
  } catch (error) {
    return { status: 0, ok: false, body: null, text: "", error: messageOf(error) };
  }
}

function get(path) {
  return request(path);
}

function mutate(path, method, payload) {
  return request(path, {
    method,
    headers: { "content-type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
}

/** Polls a check that reports { done, detail } until it is done or time runs out. */
async function poll(label, timeoutMs, check) {
  const deadline = Date.now() + timeoutMs;
  let last = "no result yet";
  while (Date.now() < deadline) {
    const result = await check();
    if (result.done) return result;
    if (result.detail !== undefined) last = result.detail;
    await delay(POLL_INTERVAL_MS);
  }
  throw new Error(
    `${label} did not finish within ${Math.round(timeoutMs / 60_000)} minute(s); last seen: ${last}`,
  );
}

function readDeploymentFromDb(id) {
  const json = psql(
    `select to_jsonb(t)::text from (select status, error from deployment where application_id = '${id}' order by created_at desc limit 1) t`,
  );
  return json ? JSON.parse(json) : null;
}

/**
 * The newest deployment of the application. The panel route takes precedence
 * when the installed revision has one; otherwise the row comes from Postgres.
 */
async function findDeployment(id) {
  if (deploymentListAvailable) {
    const response = await get(`/api/applications/${encodeURIComponent(id)}/deployments`);
    if (response.status === 404 || response.status === 405) {
      deploymentListAvailable = false;
      console.log(
        "NOTE GET /api/applications/<id>/deployments is not exposed, reading deployments through Postgres",
      );
    } else if (response.status === 0) {
      throw new Error(`GET the deployment list failed: ${response.error}`);
    } else if (!response.ok) {
      throw new Error(`GET the deployment list answered ${response.status}`);
    } else {
      const rows = Array.isArray(response.body) ? response.body : response.body?.deployments;
      if (!Array.isArray(rows)) {
        deploymentListAvailable = false;
        console.log(
          "NOTE GET /api/applications/<id>/deployments returned no list, reading deployments through Postgres",
        );
      } else {
        const latest = [...rows].sort(
          (a, b) => Date.parse(b?.createdAt ?? 0) - Date.parse(a?.createdAt ?? 0),
        )[0];
        return latest ?? null;
      }
    }
  }
  return readDeploymentFromDb(id);
}

function resolveEnvironment(projects) {
  const project = projects?.find((entry) => entry.environments?.length > 0);
  return asUuid(project?.environments?.[0]?.id, "environment id");
}

async function main() {
  const projects = await get("/api/projects");
  if (!projects.ok) {
    throw new Error(`GET /api/projects answered ${projects.status || projects.error}`);
  }
  const environmentId = resolveEnvironment(projects.body?.projects);
  console.log(`environment ${environmentId}`);

  const created = await mutate("/api/applications", "POST", {
    name: applicationName,
    environmentId,
    sourceType: "image",
    dockerImage: "nginx:alpine",
    kind: "web",
    port: 80,
    healthcheckPath: "/",
    volumes: [],
    buildType: "dockerfile",
    gitBranch: "main",
  });

  const createdId = typeof created.body?.id === "string" ? created.body.id : null;
  applicationId = createdId;
  if (created.status !== 201 || !createdId) {
    throw new Error(
      `POST /api/applications answered ${created.status}: ${created.text.slice(0, 300)}`,
    );
  }
  asUuid(createdId, "application id");
  record("the application is created", true, `id ${createdId}`);

  const started = await mutate(`/api/applications/${encodeURIComponent(createdId)}/deploy`, "POST");
  if (started.status !== 202 && started.status !== 200) {
    throw new Error(
      `POST /api/applications/<id>/deploy answered ${started.status}: ${started.text.slice(0, 300)}`,
    );
  }
  record("the deployment is queued", true, `the deploy endpoint answered ${started.status}`);

  const deployment = await poll("the deployment", DEPLOY_DEADLINE_MS, async () => {
    const row = await findDeployment(createdId);
    if (!row) return { done: false, detail: "no deployment row yet" };
    if (row.status === "failed" || row.status === "cancelled" || row.status === "rolled_back") {
      throw new Error(`the deployment ended ${row.status}${row.error ? `: ${row.error}` : ""}`);
    }
    return { done: row.status === "running", detail: `status ${row.status}` };
  });
  record("the deployment reaches running", true, deployment.detail);

  const containersBefore = applicationContainerIds(createdId);
  if (containersBefore.length === 0) {
    throw new Error("the deployment is running but no container carries the application label");
  }
  record(
    "the application container exists",
    true,
    `${containersBefore.join(", ")} carries enerthya.application`,
  );

  const removed = await mutate(`/api/applications/${encodeURIComponent(createdId)}`, "DELETE");
  if (removed.status !== 200 && removed.status !== 202 && removed.status !== 204) {
    throw new Error(`DELETE /api/applications/<id> answered ${removed.status}`);
  }
  removalRequested = true;
  record("removal is accepted", true, `DELETE answered ${removed.status}`);

  const state = { listed: true, containers: -1, ready: 0 };
  await poll("application teardown", TEARDOWN_DEADLINE_MS, async () => {
    const listed = await get("/api/applications");
    if (!listed.ok) {
      throw new Error(`GET /api/applications answered ${listed.status || listed.error}`);
    }
    const rows = Array.isArray(listed.body) ? listed.body : listed.body?.applications;
    if (!Array.isArray(rows)) {
      throw new Error("GET /api/applications returned no application list");
    }
    state.listed = rows.some((row) => row.id === createdId);
    state.containers = applicationContainerIds(createdId).length;
    state.ready = (await get("/api/ready")).status;
    return {
      done: !state.listed && state.containers === 0 && state.ready === 200,
      detail: `listed=${state.listed} containers=${state.containers} ready=${state.ready}`,
    };
  });

  record("the application leaves the panel", !state.listed, "no row in GET /api/applications");
  record(
    "the container label is gone",
    state.containers === 0,
    "no container carries enerthya.application",
  );
  record(
    "the panel is ready after teardown",
    state.ready === 200,
    `GET /api/ready answered ${state.ready}`,
  );
}

try {
  await main();
} catch (error) {
  record("the validation ran to completion", false, messageOf(error));
  if (applicationId && !removalRequested) {
    const removed = await mutate(
      `/api/applications/${encodeURIComponent(applicationId)}`,
      "DELETE",
    );
    console.log(`NOTE best-effort cleanup DELETE answered ${removed.status || removed.error}`);
  }
}

const failed = checks.filter((ok) => !ok).length;
if (failed > 0) {
  console.error(`FAIL: ${failed} application teardown check(s) failed`);
  process.exit(1);
}
console.log("PASS: deleting an application stopped its container and left the panel ready");
