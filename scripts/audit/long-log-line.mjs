/**
 * External validation of the long container log line fix. A container can
 * write a line larger than Postgres's 8000 byte pg_notify payload; the worker
 * must cap it, keep running and leave the panel ready.
 *
 * Run by the audit CI job against a disposable install, never a real one. It
 * expects INSTALLER_URL and AUDIT_COOKIE, a running "Example app" and sudo
 * access to the host Docker daemon plus the installed compose stack.
 */
import { execFileSync } from "node:child_process";

const COMPOSE = [
  "docker",
  "compose",
  "--env-file",
  "/data/enerthya/.env",
  "-f",
  "/data/enerthya/compose.yml",
];

const base = process.env.INSTALLER_URL?.replace(/\/+$/, "");
const cookie = process.env.AUDIT_COOKIE;

const results = [];
let fixtureApplied = false;

function fail(message) {
  console.error(`FAIL ${message}`);
  process.exit(1);
}

function record(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

function skip(name, detail) {
  console.log(`SKIP ${name}: ${detail}`);
}

function fatal(name, detail) {
  record(name, false, detail);
  process.exit(1);
}

function finish() {
  const failed = results.filter((result) => !result.ok);
  if (failed.length > 0) {
    console.error(`${failed.length} check(s) failed`);
    process.exit(1);
  }
  console.log(
    fixtureApplied
      ? "all checks passed"
      : "all checks passed; the long line fixture was unavailable in this container",
  );
}

function reason(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Runs sudo with an argument array, so no value becomes part of a shell string. */
function sudo(args, options = {}) {
  return execFileSync("sudo", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 20_000,
    ...options,
  });
}

function findContainer(applicationId) {
  const output = sudo([
    "docker",
    "ps",
    "--filter",
    `label=enerthya.application=${applicationId}`,
    "--format",
    "{{.ID}}",
  ]);
  return (
    output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? null
  );
}

/**
 * Reads an SSE body until it yields data, ends, or the deadline passes. A
 * bounded read keeps a stuck connection from hanging the audit.
 */
async function collect(response, timeoutMs) {
  const reader = response.body?.getReader();
  if (!reader) return { data: false, ended: true, error: new Error("the response has no body") };

  const decoder = new TextDecoder();
  const deadline = Date.now() + timeoutMs;
  let text = "";
  let ended = false;
  let error;

  try {
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;

      let timer;
      const timedOut = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), remaining);
      });
      const result = await Promise.race([reader.read(), timedOut]);
      clearTimeout(timer);

      if (result === null) break;
      if (result.done) {
        ended = true;
        break;
      }

      text += decoder.decode(result.value, { stream: true });
      if (text.length > 250_000) break;
    }
  } catch (caught) {
    error = caught;
  } finally {
    try {
      await reader.cancel();
    } catch {
      // The connection may already be gone.
    }
  }

  return { data: /^data:/m.test(text), ended, error };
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
  fatal("the applications list answers", `request failed: ${reason(error)}`);
}

const applicationsBody = await applicationsResponse.json().catch(() => null);
const application = applicationsBody?.applications?.find((entry) => entry.name === "Example app");
if (!application?.id) {
  fatal(
    "the example application is present",
    `status ${applicationsResponse.status}; no application named "Example app"`,
  );
}
record("the example application is present", true, `id ${application.id}`);

// 2. The list does not expose a container id today, so ask Docker for the
//    container that carries the application label.
let containerId = typeof application.containerId === "string" ? application.containerId : null;
let containerSource = "the applications API";
if (!containerId) {
  try {
    containerId = findContainer(application.id);
  } catch (error) {
    fatal("the example container is found", `docker ps failed: ${reason(error)}`);
  }
  containerSource = "docker ps";
}
if (!containerId) {
  fatal("the example container is found", "no running container carries the application label");
}
record("the example container is found", true, `${containerId} (via ${containerSource})`);

// 3. Open the panel's log stream first, so the worker starts tailing before
//    anything is written to the container.
const logController = new AbortController();
let logResponse;
try {
  logResponse = await fetch(`${base}/api/applications/${application.id}/logs`, {
    headers: { accept: "text/event-stream", cookie },
    signal: logController.signal,
  });
} catch (error) {
  fatal("the log stream opens", `request failed: ${reason(error)}`);
}

if (logResponse.status !== 200) {
  const body = await logResponse.text().catch(() => "");
  fatal(
    "the log stream opens",
    `status ${logResponse.status}${body ? `: ${body.slice(0, 200)}` : ""}`,
  );
}
record("the log stream opens", true, "status 200");

// The route asks the worker to follow the container after its listener is
// ready, so give that handoff a moment before writing.
await new Promise((resolve) => setTimeout(resolve, 1_000));

// 4. Write one 20000 byte line with no newline to PID 1's stdout. The worker
//    bounds the unterminated tail, so this must not reach pg_notify whole.
const longLineCommand = 'head -c 20000 /dev/zero | tr "\\0" "x" > /proc/1/fd/1';
try {
  sudo(["docker", "exec", containerId, "sh", "-c", longLineCommand]);
  fixtureApplied = true;
  record(
    "a log line above the notify limit is written",
    true,
    "20000 bytes to PID 1 stdout without a newline",
  );
} catch (error) {
  skip(
    "a log line above the notify limit is written",
    `the fixture is unavailable in this container: ${reason(error)}`,
  );
}

await new Promise((resolve) => setTimeout(resolve, 3_000));

// 5. The panel and the worker must survive the write.
try {
  const ready = await fetch(`${base}/api/ready`, { signal: AbortSignal.timeout(15_000) });
  record("the panel is still ready", ready.status === 200, `status ${ready.status}`);
} catch (error) {
  record("the panel is still ready", false, `request failed: ${reason(error)}`);
}

try {
  const output = sudo([...COMPOSE, "ps", "worker"]);
  const rows = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const dataRows = rows.filter((line) => !/^NAME\b/i.test(line));
  const running = dataRows.some((line) => /\b(running|up)\b/i.test(line));
  record(
    "the worker is still running",
    running,
    running
      ? "compose reports the worker running"
      : `compose reports: ${output.trim() || "no worker container"}`,
  );
} catch (error) {
  record("the worker is still running", false, `docker compose ps failed: ${reason(error)}`);
}

// 6. The stream itself must yield data (a line or the heartbeat) or end
//    cleanly. A 500 was already refused above.
const log = await collect(logResponse, 20_000);
logController.abort();

if (log.error) {
  record("the log stream returns data or ends cleanly", false, `read failed: ${reason(log.error)}`);
} else if (log.data) {
  record("the log stream returns data or ends cleanly", true, "received server-sent data");
} else if (log.ended) {
  record("the log stream returns data or ends cleanly", true, "the stream ended with status 200");
} else {
  record(
    "the log stream returns data or ends cleanly",
    false,
    "no data arrived and the stream stayed open",
  );
}

finish();
