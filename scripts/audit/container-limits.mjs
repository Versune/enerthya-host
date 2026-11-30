/**
 * External validation of the resource and log limits applied to application
 * containers, plus the memory ceiling of a managed database container.
 *
 * Run by the audit CI job against a disposable install, never a real one. It
 * expects INSTALLER_URL and AUDIT_COOKIE, a running "Example app", and sudo
 * access to the host Docker daemon.
 */
import { execFileSync } from "node:child_process";

const base = process.env.INSTALLER_URL?.replace(/\/+$/, "");
const cookie = process.env.AUDIT_COOKIE;

const MIB = 1024 * 1024;
const APP_MEMORY = 512 * MIB;
const DATABASE_MEMORY = 1024 * MIB;
const NANO_CPUS = 1_000_000_000;
const PIDS_LIMIT = 512;

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

function skip(name, detail) {
  console.log(`SKIP ${name}: ${detail}`);
}

function fail(message) {
  console.error(`FAIL ${message}`);
  process.exit(1);
}

function reason(error) {
  return error instanceof Error ? error.message : String(error);
}

function finish() {
  const failed = results.filter((result) => !result.ok);
  if (failed.length > 0) {
    console.error(`${failed.length} check(s) failed`);
    process.exit(1);
  }
  console.log("all checks passed");
}

/** Runs sudo with an argument array, so no value becomes part of a shell string. */
function sudo(args) {
  return execFileSync("sudo", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 30_000,
  });
}

function runningContainerIds(filter) {
  const output = sudo(["docker", "ps", "--filter", filter, "--format", "{{.ID}}"]);
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function inspect(containerId) {
  const output = sudo(["docker", "inspect", containerId]);
  const parsed = JSON.parse(output);
  return Array.isArray(parsed) ? parsed[0] : parsed;
}

if (!base) fail("INSTALLER_URL is not set");
if (!cookie) fail("AUDIT_COOKIE is not set");

// 1. The guided example is the fixture target.
let applicationsResponse;
try {
  applicationsResponse = await fetch(`${base}/api/applications`, {
    headers: { cookie },
    signal: AbortSignal.timeout(15_000),
  });
} catch (error) {
  fail(`the applications request failed: ${reason(error)}`);
}

const applicationsBody = await applicationsResponse.json().catch(() => null);
const application = applicationsBody?.applications?.find((entry) => entry.name === "Example app");
if (!application?.id) {
  fail(`no application named "Example app" (status ${applicationsResponse.status})`);
}
record("the example application is present", true, `id ${application.id}`);

// 2. The container that carries the application label.
let applicationContainerIds;
try {
  applicationContainerIds = runningContainerIds(`label=enerthya.application=${application.id}`);
} catch (error) {
  fail(`docker ps failed for the example application: ${reason(error)}`);
}
const applicationContainerId = applicationContainerIds[0];
if (!applicationContainerId) {
  fail(`no running container carries label enerthya.application=${application.id}`);
}
record("the example container is running", true, applicationContainerId);

// 3. Every limit createAndStart is expected to set for an application.
let applicationInfo;
try {
  applicationInfo = inspect(applicationContainerId);
} catch (error) {
  fail(`docker inspect failed for ${applicationContainerId}: ${reason(error)}`);
}
const hostConfig = applicationInfo?.HostConfig ?? {};
const logConfig = hostConfig.LogConfig ?? {};
const logOptions = logConfig.Config ?? {};

record(
  "the application memory limit is 512 MiB",
  hostConfig.Memory === APP_MEMORY,
  `Memory ${hostConfig.Memory} (expected ${APP_MEMORY})`,
);
record(
  "the application swap limit equals memory",
  hostConfig.MemorySwap === hostConfig.Memory && hostConfig.MemorySwap === APP_MEMORY,
  `MemorySwap ${hostConfig.MemorySwap} (expected ${APP_MEMORY})`,
);
record(
  "the application CPU limit is one core",
  hostConfig.NanoCpus === NANO_CPUS,
  `NanoCpus ${hostConfig.NanoCpus} (expected ${NANO_CPUS})`,
);
record(
  "the application process limit is 512",
  hostConfig.PidsLimit === PIDS_LIMIT,
  `PidsLimit ${hostConfig.PidsLimit} (expected ${PIDS_LIMIT})`,
);
record(
  "the application log driver is json-file",
  logConfig.Type === "json-file",
  `LogConfig.Type ${logConfig.Type} (expected json-file)`,
);
record(
  "the application log rotation is 10m x 3",
  logOptions["max-size"] === "10m" && logOptions["max-file"] === "3",
  `max-size ${logOptions["max-size"]}, max-file ${logOptions["max-file"]} (expected 10m, 3)`,
);

// 4. A managed database is optional at this moment; absence is a skip.
let databaseContainerIds;
try {
  databaseContainerIds = runningContainerIds("label=enerthya.database");
} catch (error) {
  fail(`docker ps failed for managed databases: ${reason(error)}`);
}
const databaseContainerId = databaseContainerIds[0];

if (!databaseContainerId) {
  skip(
    "a managed database container is running",
    "no running container carries the database label",
  );
} else {
  let databaseInfo;
  try {
    databaseInfo = inspect(databaseContainerId);
  } catch (error) {
    fail(`docker inspect failed for ${databaseContainerId}: ${reason(error)}`);
  }
  const databaseHostConfig = databaseInfo?.HostConfig ?? {};
  record(
    "the database memory limit is 1024 MiB",
    databaseHostConfig.Memory === DATABASE_MEMORY,
    `Memory ${databaseHostConfig.Memory} (expected ${DATABASE_MEMORY})`,
  );
}

finish();
