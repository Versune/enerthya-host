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
 * refusal. Terminal streams then take every slot: each one holds its slot for as
 * long as it stays open, so the result does not depend on how fast the panel
 * answers. With all of them held the preview must be a 503, and it must work
 * again once they close.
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
const MAX_LISTENERS = 32;
const PREVIEWS = 5;
const REFUSAL_TIMEOUT_MS = 20_000;
const RELEASE_TIMEOUT_MS = 20_000;
const REQUEST_TIMEOUT_MS = 20_000;
const READY_TIMEOUT_MS = 15_000;
const capMessage = /too many open streams/i;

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

// 2. Prove the route and the worker answer while there are free slots.
const previewPath = `/api/deployments/example/preview?organization=${encodeURIComponent(
  organizationId,
)}`;
const baseline = await request(previewPath, { headers: { cookie, origin: base } });
record(
  "the preview answers while there are free slots",
  baseline.status === 200,
  baseline.status === 0 ? `request failed: ${baseline.error}` : `status ${baseline.status}`,
);

if (baseline.status !== 200) {
  console.error("FAIL: the preview is unhealthy, so a 503 would not prove the cap");
  process.exit(1);
}

const applicationsResponse = await request("/api/applications", { headers: { cookie } });
const applicationId = parseJson(applicationsResponse.body)?.applications?.find(
  (application) => application.name === "Example app",
)?.id;
if (!applicationId) {
  console.error("FAIL: the example application was not listed, so no stream can hold a slot");
  process.exit(1);
}

// 3. Take every slot with streams that stay open until `holders` is aborted. The
//    panel sends nothing before the shell writes, so an accepted stream is one
//    that has not answered. A refusal proves that every slot was taken.
const holders = new AbortController();
const refused = await Promise.race([
  Promise.any(
    Array.from({ length: MAX_LISTENERS + 1 }, async (_, index) => {
      const response = await fetch(
        `${base}/api/applications/${applicationId}/terminal/stream?session=cap-${index}`,
        { headers: { cookie }, signal: holders.signal },
      );
      if (response.status !== 503) throw new Error(`status ${response.status}`);
      return response.text();
    }),
  ).catch((error) => `no refusal: ${error.errors?.[0] ?? error}`),
  new Promise((resolve) => setTimeout(resolve, REFUSAL_TIMEOUT_MS, "no refusal in time")),
]);
record(
  `stream ${MAX_LISTENERS + 1} is refused, and names the cap`,
  capMessage.test(refused),
  refused.slice(0, 120),
);

const previews = await Promise.all(
  Array.from({ length: PREVIEWS }, () =>
    request(previewPath, { headers: { cookie, origin: base } }),
  ),
);
const statuses = previews.map((entry) => entry.status || entry.error).join(", ");
record(
  "every preview is refused while the slots are taken",
  previews.every((entry) => entry.status === 503),
  statuses,
);

// 4. Closing the streams gives the slots back.
holders.abort();
const releaseDeadline = Date.now() + RELEASE_TIMEOUT_MS;
let recovered = await request(previewPath, { headers: { cookie, origin: base } });
while (recovered.status !== 200 && Date.now() < releaseDeadline) {
  await new Promise((resolve) => setTimeout(resolve, 500));
  recovered = await request(previewPath, { headers: { cookie, origin: base } });
}
record(
  "the preview answers again once the streams close",
  recovered.status === 200,
  recovered.status === 0 ? `request failed: ${recovered.error}` : `status ${recovered.status}`,
);

// 5. The panel must still answer its readiness probe.
const ready = await request("/api/ready", { headers: { cookie } }, READY_TIMEOUT_MS);
const readyBody = parseJson(ready.body);
record(
  "the panel is still ready",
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
  `PASS: the shared ${MAX_LISTENERS}-LISTEN cap refuses a preview and the panel recovers`,
);
