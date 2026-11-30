/**
 * External validation of the shared 32-LISTEN cap on the example preview route.
 *
 * apps/web/app/api/deployments/example/preview/route.ts requires the
 * "organization" query parameter, then calls askExampleWorker. That helper takes
 * a slot from apps/web/lib/listener-cap.ts (32 concurrent Postgres LISTEN
 * connections) and returns null when none is free. The route turns that null
 * into a 503. No deployment query parameter is read, so only organization is
 * sent.
 *
 * The guided example is already deployed and running, and AUDIT_COOKIE holds the
 * owner session. Run by the audit CI job against a disposable install, never
 * against a real deployment.
 *
 * URL shape under test:
 *   GET {INSTALLER_URL}/api/deployments/example/preview?organization={orgId}
 *
 * A single preview runs first so a worker outage cannot be mistaken for a cap
 * refusal. Then 160 concurrent GETs exercise the slot window. At least one must
 * be a 503, none may be a 500, and the panel must still be ready afterwards.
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
const BURST = 160;
const MAX_LISTENERS = 32;
const REQUEST_TIMEOUT_MS = 20_000;
const READY_TIMEOUT_MS = 15_000;
// The preview route answers "The worker could not reach the NGINX example." when
// the helper returns null, which is the same reply for the cap and a timeout.
const capMessage = /too many open streams|too many open listeners|could not reach|unavailable/i;

const results = [];

function record(name, ok, detail) {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

function reason(error) {
  return error instanceof Error ? error.message : String(error);
}

async function request(path, init = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${base}${path}`, { ...init, signal: controller.signal });
    const body = await response.text();
    return { status: response.status, ok: response.ok, body, error: null };
  } catch (error) {
    return { status: 0, ok: false, body: "", error: reason(error) };
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text || "null");
  } catch {
    return null;
  }
}

// 1. Resolve the active organization and the running example deployment.
const organizationsResponse = await request("/api/auth/organization/list", {
  headers: { cookie },
});
const organizationsBody = parseJson(organizationsResponse.body);
const organizations = Array.isArray(organizationsBody)
  ? organizationsBody
  : (organizationsBody?.organizations ?? []);
const organization = organizations[0];
record(
  "the session belongs to an organization",
  organizationsResponse.ok && typeof organization?.id === "string",
  organizationsResponse.status === 0
    ? `request failed: ${organizationsResponse.error}`
    : `${organizations.length} organization(s), status ${organizationsResponse.status}`,
);

if (typeof organization?.id !== "string") {
  console.error("FAIL: cannot identify the active organization");
  process.exit(1);
}
const organizationId = organization.id;

const examplePath = `/api/deployments/example?organization=${encodeURIComponent(organizationId)}`;
const exampleResponse = await request(examplePath, { headers: { cookie } });
const deployment = parseJson(exampleResponse.body)?.deployment ?? null;
record(
  "the guided example deployment is running",
  exampleResponse.ok && typeof deployment?.id === "string" && deployment.status === "running",
  exampleResponse.status === 0
    ? `request failed: ${exampleResponse.error}`
    : `status ${exampleResponse.status}, deployment ${deployment?.status ?? "missing"}`,
);

if (typeof deployment?.id !== "string" || deployment.status !== "running") {
  console.error("FAIL: the guided example is not running, so the preview cap cannot be exercised");
  process.exit(1);
}
console.log(`The guided example deployment is ${deployment.id}`);

// 2. Prove the route and the worker answer before the burst.
const previewPath = `/api/deployments/example/preview?organization=${encodeURIComponent(
  organizationId,
)}`;
const baseline = await request(previewPath, { headers: { cookie, origin: base } });
record(
  "the preview answers before the burst",
  baseline.status === 200,
  baseline.status === 0 ? `request failed: ${baseline.error}` : `status ${baseline.status}`,
);

if (baseline.status !== 200) {
  console.error(
    "FAIL: the preview is unhealthy before the burst, so a 503 would not prove the cap",
  );
  process.exit(1);
}

// 3. Fire the burst. Every fetch starts before any is awaited, so the panel sees
//    the requests concurrently.
const burst = await Promise.all(
  Array.from({ length: BURST }, () => request(previewPath, { headers: { cookie, origin: base } })),
);

const counts = new Map();
for (const entry of burst) counts.set(entry.status, (counts.get(entry.status) ?? 0) + 1);
const summary = [...counts.entries()]
  .sort(([left], [right]) => left - right)
  .map(([status, count]) => `${status} x${count}`)
  .join(", ");
const refusals = burst.filter((entry) => entry.status === 503);
const capped = refusals.filter((entry) => capMessage.test(entry.body));
const serverErrors = burst.filter((entry) => entry.status === 500);
const transportErrors = burst.filter((entry) => entry.status === 0);

record(
  "no preview request answers 500",
  serverErrors.length === 0,
  `${serverErrors.length} of ${BURST} answered 500 (${summary || "no responses"})`,
);
record(
  "the burst gets a response from every request",
  transportErrors.length === 0,
  transportErrors.length === 0
    ? `${BURST} responses received`
    : `${transportErrors.length} request(s) failed: ${transportErrors[0].error}`,
);
record(
  `at least one of ${BURST} concurrent previews is refused`,
  refusals.length >= 1,
  `${refusals.length} answered 503 (${summary || "no responses"})`,
);
record(
  "a refused preview names the cap or an unreachable worker",
  capped.length >= 1,
  refusals.length === 0
    ? "no 503 to inspect"
    : `${capped.length} of ${refusals.length} matched the expected message`,
);

// 4. The panel must still answer its readiness probe after the burst.
const ready = await request("/api/ready", { headers: { cookie } }, READY_TIMEOUT_MS);
const readyBody = parseJson(ready.body);
record(
  "the panel is still ready after the burst",
  ready.status === 200 && readyBody?.status === "ready",
  ready.status === 0
    ? `request failed: ${ready.error}`
    : `status ${ready.status}, ${readyBody?.status ?? "no status"}`,
);

const failed = results.filter((ok) => !ok).length;
if (failed > 0) {
  console.error(`${failed} preview cap check(s) failed`);
  process.exit(1);
}
console.log(
  `PASS: the shared ${MAX_LISTENERS}-LISTEN cap refuses concurrent previews and the panel recovers`,
);
