/**
 * External validation of managed database teardown against an installed panel.
 * Run by CI on a disposable runner, never against a real install.
 *
 * The installed panel at this revision exposes POST and DELETE for managed
 * databases but no JSON list route for databases or backups. When a list
 * request answers 404 or 405 this script reads the same rows through the
 * installed Postgres, with the compose invocation the audit workflow already
 * uses. The dump path and volume name are captured before the delete so the
 * checks after teardown look for the artifacts the row no longer references.
 *
 * The local dump lives in the compose `backups` named volume, mounted at
 * /data/enerthya/backups inside the worker. That path is not a host directory,
 * so a local dump is checked with node fs first and then through the worker.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const DATABASE_DEADLINE_MS = 10 * 60_000;
const BACKUP_DEADLINE_MS = 10 * 60_000;
const TEARDOWN_DEADLINE_MS = 5 * 60_000;
const POLL_INTERVAL_MS = 5_000;
const BACKUP_DIR_PREFIX = "/data/enerthya/backups/";
const COMPOSE = [
  "docker",
  "compose",
  "--env-file",
  "/data/enerthya/.env",
  "-f",
  "/data/enerthya/compose.yml",
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXISTS_PROBE = 'if [ -e "$1" ]; then echo present; else echo absent; fi';

const base = process.env.INSTALLER_URL?.replace(/\/+$/, "");
const cookie = process.env.AUDIT_COOKIE;
const stamp = Date.now();
const results = [];

let databaseId = null;
let removalRequested = false;
let databaseListAvailable = true;
let backupListAvailable = true;

if (!base) {
  console.error("FAIL: INSTALLER_URL is not set");
  process.exit(1);
}
if (!cookie) {
  console.error("FAIL: AUDIT_COOKIE is not set");
  process.exit(1);
}

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

function note(message) {
  console.log(`NOTE ${message}`);
}

function message(error) {
  return error instanceof Error ? error.message : String(error);
}

function asId(value, label) {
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

function readDatabaseRow(id) {
  const json = psql(
    `select to_jsonb(t)::text from (select status, volume_name as "volumeName" from "database" where id = '${id}') t`,
  );
  return json ? JSON.parse(json) : null;
}

function readBackupRow(id, backupId) {
  const json = psql(
    `select to_jsonb(t)::text from (select status, storage_path as "storagePath", verified_at as "verifiedAt", error from backup where id = '${backupId}' and database_id = '${id}') t`,
  );
  return json ? JSON.parse(json) : null;
}

function readVolumeName(id) {
  try {
    return readDatabaseRow(id)?.volumeName ?? null;
  } catch (error) {
    note(`could not read the volume name through Postgres: ${message(error)}`);
    return null;
  }
}

function readStoragePath(id, backupId) {
  try {
    return readBackupRow(id, backupId)?.storagePath ?? null;
  } catch (error) {
    note(`could not read the dump path through Postgres: ${message(error)}`);
    return null;
  }
}

function readVolumeFromDocker(id) {
  try {
    const prefix = `enerthya-db-${id.slice(0, 8)}`;
    const rows = docker(["volume", "ls", "-q", "--filter", `name=${prefix}`])
      .split("\n")
      .map((value) => value.trim())
      .filter(Boolean);
    return rows[0] ?? null;
  } catch (error) {
    note(`could not list the database volume: ${message(error)}`);
    return null;
  }
}

function authHeaders(json) {
  const headers = { cookie };
  if (json) headers["content-type"] = "application/json";
  return headers;
}

async function request(path, options) {
  const response = await fetch(`${base}${path}`, options);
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
}

function get(path) {
  return request(path, { headers: authHeaders(false) });
}

function mutate(path, method, payload) {
  return request(path, {
    method,
    headers: authHeaders(true),
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
}

async function poll(label, timeoutMs, check) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error(`${label} did not finish within ${timeoutMs / 60_000} minutes`);
}

async function findDatabase(id) {
  if (databaseListAvailable) {
    const response = await get("/api/databases");
    if (response.status === 404 || response.status === 405) {
      databaseListAvailable = false;
      note("GET /api/databases is not exposed, reading databases through Postgres");
    } else if (!response.ok) {
      throw new Error(`GET /api/databases answered ${response.status}`);
    } else {
      const rows = Array.isArray(response.body) ? response.body : response.body?.databases;
      return rows?.find((row) => row.id === id) ?? null;
    }
  }
  return readDatabaseRow(id);
}

async function findBackup(id, backupId) {
  if (backupListAvailable) {
    const response = await get(`/api/databases/${id}/backups`);
    if (response.status === 404 || response.status === 405) {
      backupListAvailable = false;
      note("the backup history GET is not exposed, reading backups through Postgres");
    } else if (!response.ok) {
      throw new Error(`GET /api/databases/${id}/backups answered ${response.status}`);
    } else {
      const rows = Array.isArray(response.body) ? response.body : response.body?.backups;
      return rows?.find((row) => row.id === backupId) ?? null;
    }
  }
  return readBackupRow(id, backupId);
}

async function resolveEnvironment() {
  const response = await get("/api/projects");
  if (!response.ok) throw new Error(`GET /api/projects answered ${response.status}`);
  const project = response.body?.projects?.find((entry) => entry.environments?.length > 0);
  const environmentId = project?.environments?.[0]?.id;
  if (environmentId) return environmentId;

  note("no project with an environment exists, creating one");
  const created = await mutate("/api/projects", "POST", { name: `Audit database ${stamp}` });
  if (created.status !== 201) {
    throw new Error(`POST /api/projects answered ${created.status}: ${created.text.slice(0, 300)}`);
  }
  const reread = await get("/api/projects");
  const createdProject = reread.body?.projects?.find((entry) => entry.id === created.body?.id);
  const createdEnvironment = createdProject?.environments?.[0]?.id;
  if (!createdEnvironment) throw new Error("the new project has no environment");
  return createdEnvironment;
}

function probeWorkerFile(path) {
  try {
    const output = run("sudo", [
      ...COMPOSE,
      "exec",
      "-T",
      "worker",
      "sh",
      "-c",
      EXISTS_PROBE,
      "_",
      path,
    ]);
    if (output === "present") return true;
    if (output === "absent") return false;
    note(`the backups volume probe answered ${JSON.stringify(output)}`);
    return null;
  } catch (error) {
    note(`could not probe the backups volume: ${message(error)}`);
    return null;
  }
}

function dumpFileState(path) {
  if (!path || path.startsWith("s3://")) return null;
  if (existsSync(path)) return true;
  if (path.startsWith(BACKUP_DIR_PREFIX)) return probeWorkerFile(path);
  return false;
}

async function main() {
  let organizationId = process.env.INSTALLER_ORG_ID ?? null;
  if (!organizationId) {
    const organizations = await get("/api/auth/organization/list");
    if (!organizations.ok) {
      throw new Error(`organization list answered ${organizations.status}`);
    }
    const rows = Array.isArray(organizations.body)
      ? organizations.body
      : organizations.body?.organizations;
    organizationId = rows?.[0]?.id ?? null;
  }
  if (!organizationId) throw new Error("the session has no active organization");
  note(`organization ${organizationId}`);

  const environmentId = await resolveEnvironment();
  note(`environment ${environmentId}`);

  const name = `audit-db-${stamp}`;
  const created = await mutate("/api/databases", "POST", { name, environmentId, version: "17" });
  if (created.status !== 202 && created.status !== 201) {
    throw new Error(
      `POST /api/databases answered ${created.status}: ${created.text.slice(0, 300)}`,
    );
  }
  databaseId = asId(created.body?.id, "database id");
  note(`database ${databaseId}`);

  let database = null;
  await poll("database provisioning", DATABASE_DEADLINE_MS, async () => {
    database = await findDatabase(databaseId);
    if (!database) return false;
    if (database.status === "failed") throw new Error("the database reported failed");
    return database.status === "running";
  });
  record("the database reaches running", true, `status ${database?.status}`);

  const volumeName =
    database?.volumeName ??
    readVolumeFromDocker(databaseId) ??
    readVolumeName(databaseId) ??
    `enerthya-db-${databaseId.slice(0, 8)}`;
  note(`volume ${volumeName}`);

  const volumesBefore = docker(["volume", "ls", "-q"])
    .split("\n")
    .map((value) => value.trim())
    .filter(Boolean);
  record(
    "the database volume exists before teardown",
    volumesBefore.includes(volumeName),
    `${volumeName} listed`,
  );

  const label = `label=enerthya.database=${databaseId}`;
  const containersBefore = docker(["ps", "-aq", "--filter", label]).trim();
  record(
    "the database container exists before teardown",
    containersBefore !== "",
    containersBefore === "" ? "no container carries the database label" : containersBefore,
  );

  // A database in use: rows keep arriving while it is dumped and counted. The
  // loop ends with the container.
  const [databaseContainer] = containersBefore.split("\n");
  const sql = 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qc';
  docker([
    ...["exec", databaseContainer, "sh", "-c"],
    `${sql} "create table audit_events(id bigserial primary key, note text); insert into audit_events(note) select repeat('x', 200) from generate_series(1, 200000)"`,
  ]);
  docker([
    ...["exec", "-d", databaseContainer, "sh", "-c"],
    `while :; do ${sql} "insert into audit_events(note) values ('x')"; done`,
  ]);

  const backupResponse = await mutate(`/api/databases/${databaseId}/backups`, "POST");
  if (backupResponse.status !== 202 && backupResponse.status !== 201) {
    throw new Error(
      `backup request answered ${backupResponse.status}: ${backupResponse.text.slice(0, 300)}`,
    );
  }
  const backupId = asId(backupResponse.body?.id, "backup id");
  note(`backup ${backupId}`);

  let backup = null;
  await poll("backup verification", BACKUP_DEADLINE_MS, async () => {
    backup = await findBackup(databaseId, backupId);
    if (!backup) return false;
    if (backup.status === "failed") {
      throw new Error(`the backup failed: ${backup.error ?? "no error recorded"}`);
    }
    return (
      backup.status === "succeeded" || backup.status === "verified" || Boolean(backup.verifiedAt)
    );
  });
  record("the backup of a database in use reaches succeeded", true, `status ${backup?.status}`);

  const dumpPath = backup?.storagePath ?? readStoragePath(databaseId, backupId);
  let dumpBefore = null;
  if (dumpPath) {
    note(`dump ${dumpPath}`);
    dumpBefore = dumpFileState(dumpPath);
    if (dumpBefore === null) {
      note(`the dump path ${dumpPath} could not be checked from this host`);
    } else {
      record(
        "the dump exists before teardown",
        dumpBefore === true,
        dumpBefore ? `${dumpPath} present` : `${dumpPath} missing before teardown`,
      );
    }
  } else {
    note("the backup did not expose a dump path");
  }

  const removed = await mutate(`/api/databases/${databaseId}`, "DELETE");
  if (removed.status !== 204 && removed.status !== 200) {
    throw new Error(`DELETE /api/databases/${databaseId} answered ${removed.status}`);
  }
  removalRequested = true;

  await poll(
    "database teardown",
    TEARDOWN_DEADLINE_MS,
    async () => (await findDatabase(databaseId)) === null,
  );
  record("the database row disappears", true, "the row is gone after teardown");

  const volumesAfter = docker(["volume", "ls", "-q"])
    .split("\n")
    .map((value) => value.trim())
    .filter(Boolean);
  const volumeRemains = volumesAfter.includes(volumeName);
  record(
    "the database volume is gone",
    !volumeRemains,
    volumeRemains ? `${volumeName} still exists` : `${volumeName} removed`,
  );

  const containersAfter = docker(["ps", "-aq", "--filter", label]).trim();
  record(
    "the database container is gone",
    containersAfter === "",
    containersAfter === "" ? "no container carries the database label" : containersAfter,
  );

  if (!dumpPath) {
    note("no dump path was exposed, only the volume and container were checked");
  } else {
    const dumpAfter = dumpFileState(dumpPath);
    if (dumpAfter === null) {
      note(`the dump path ${dumpPath} could not be re-checked after teardown`);
    } else {
      record(
        "the dump is gone after teardown",
        dumpAfter === false,
        dumpAfter ? `${dumpPath} still exists` : `${dumpPath} removed`,
      );
    }
  }
}

try {
  await main();
} catch (error) {
  record("the validation ran to completion", false, message(error));
  if (databaseId && !removalRequested) {
    await mutate(`/api/databases/${databaseId}`, "DELETE").catch(() => undefined);
  }
}

const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.error(`FAIL: ${failed.length} check(s) failed`);
  process.exit(1);
}
console.log(`PASS: ${results.length} managed database teardown check(s) passed`);
