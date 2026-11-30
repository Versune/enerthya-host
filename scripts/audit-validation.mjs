/**
 * External validation of audit leads against an installed panel. Run by the
 * audit-validation CI job on a disposable runner, never against a real install.
 */
import { appendFileSync } from "node:fs";

const base = process.env.INSTALLER_URL;
if (!base) throw new Error("INSTALLER_URL is not set");

const password = "correct horse battery staple";
const stamp = Date.now();
const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

async function signUp(email) {
  const response = await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ name: "Audit Validation", email, password }),
  });
  const cookies = response.headers.getSetCookie?.() ?? [];
  return { status: response.status, ok: response.ok, cookies };
}

// 1. Two concurrent claims: the unique install-owner index must let one
//    through and reject the other.
const emailA = `audit-a-${stamp}@example.test`;
const emailB = `audit-b-${stamp}@example.test`;
const [first, second] = await Promise.all([signUp(emailA), signUp(emailB)]);
const admitted = [first, second].filter((result) => result.ok).length;
record(
  "concurrent first sign-ups",
  admitted === 1,
  `${admitted} of 2 admitted (statuses ${first.status}, ${second.status})`,
);

// 2. Once an account exists, a fresh address must be refused.
const third = await signUp(`audit-c-${stamp}@example.test`);
record("uninvited sign-up after the first account", !third.ok, `status ${third.status}`);

const winner = [first, second].find((result) => result.ok);
const cookie = winner?.cookies.map((value) => value.split(";")[0]).join("; ") ?? "";
const winnerEmail = winner === first ? emailA : emailB;
// Later validation steps run in their own shell; hand them the session.
if (process.env.GITHUB_ENV && cookie) {
  appendFileSync(
    process.env.GITHUB_ENV,
    `AUDIT_COOKIE=${cookie}\nAUDIT_EMAIL=${winnerEmail}\n`,
  );
}
const organization = await fetch(`${base}/api/auth/organization/create`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: base, cookie },
  body: JSON.stringify({ name: "Audit Validation", slug: `audit-${stamp}` }),
});
record(
  "the claimed account creates its organization",
  organization.ok,
  `status ${organization.status}`,
);

// 3. The application quota: 25 rows are accepted, the 26th must be refused
//    before any row or worker job exists.
const authHeaders = () => ({ "content-type": "application/json", origin: base, cookie });
const projectResponse = await fetch(`${base}/api/projects`, {
  method: "POST",
  headers: authHeaders(),
  body: JSON.stringify({ name: `Audit ${stamp}` }),
});
const project = await projectResponse.json();
const projectsResponse = await fetch(`${base}/api/projects`, { headers: { cookie } });
const projectsBody = await projectsResponse.json();
const environmentId = projectsBody.projects?.find((entry) => entry.id === project.id)
  ?.environments?.[0]?.id;
record("a project and its environment", Boolean(environmentId), `status ${projectResponse.status}`);

let created = 0;
let lastStatus = 0;
if (environmentId) {
  for (let index = 0; index < 26; index += 1) {
    const response = await fetch(`${base}/api/applications`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        name: `Audit app ${index}`,
        environmentId,
        sourceType: "image",
        kind: "service",
        volumes: [],
        dockerImage: "nginx:alpine",
        gitBranch: "main",
        buildType: "dockerfile",
        port: 80,
        healthcheckPath: "/",
      }),
    });
    if (response.status === 201) created += 1;
    lastStatus = response.status;
  }
}
record(
  "application quota accepts 25 and refuses the 26th",
  created === 25 && lastStatus === 409,
  `${created} created, 26th answered ${lastStatus}`,
);

// 4. Deploy the guided example through the real worker, then use its
//    application for the terminal stream cap.
const organizationsResponse = await fetch(`${base}/api/auth/organization/list`, {
  headers: { cookie },
});
const organizationsBody = await organizationsResponse.json();
const organizationId = Array.isArray(organizationsBody)
  ? organizationsBody[0]?.id
  : organizationsBody.organizations?.[0]?.id;
let exampleStatus = "not started";
let exampleApplicationId;
if (organizationId) {
  const exampleUrl = `${base}/api/deployments/example?organization=${organizationId}`;
  await fetch(exampleUrl, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ previousId: null }),
  });
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    const response = await fetch(exampleUrl, { headers: { cookie } });
    const body = await response.json();
    exampleStatus = body.deployment?.status ?? "missing";
    exampleApplicationId = body.deployment?.applicationId ?? exampleApplicationId;
    if (exampleStatus === "running" || exampleStatus === "failed") break;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
}
record("the guided example deploys", exampleStatus === "running", `status ${exampleStatus}`);

if (!exampleApplicationId) {
  const applicationsResponse = await fetch(`${base}/api/applications`, { headers: { cookie } });
  const applicationsBody = await applicationsResponse.json();
  exampleApplicationId = applicationsBody.applications?.find(
    (application) => application.name === "Example app",
  )?.id;
}

let refusedStreams = 0;
if (exampleApplicationId) {
  const streams = await Promise.all(
    Array.from({ length: 40 }, (_, index) =>
      fetch(
        `${base}/api/applications/${exampleApplicationId}/terminal/stream?session=audit-${index}`,
        {
          headers: { cookie },
          signal: AbortSignal.timeout(8_000),
        },
      ).catch(() => ({ status: 0 })),
    ),
  );
  refusedStreams = streams.filter((response) => response.status === 503).length;
}
record(
  "terminal SSE cap refuses excess streams",
  refusedStreams >= 1,
  `${refusedStreams} of 40 answered 503`,
);

// 3. The shared LISTEN budget: 40 concurrent stats requests, at most 32 get a
//    listener, so at least one must be refused with 503.
const stats = await Promise.all(
  Array.from({ length: 40 }, () =>
    fetch(`${base}/api/host/stats`, {
      headers: cookie ? { cookie } : {},
      signal: AbortSignal.timeout(15_000),
    }).catch(() => ({ status: 0 })),
  ),
);
const refused = stats.filter((response) => response.status === 503).length;
record("listener cap refuses excess streams", refused >= 1, `${refused} of 40 answered 503`);

const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.error(`${failed.length} validation(s) failed`);
  process.exit(1);
}
console.log("all validations passed");
