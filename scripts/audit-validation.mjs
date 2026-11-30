/**
 * External validation of audit leads against an installed panel. Run by the
 * audit-validation CI job on a disposable runner, never against a real install.
 */
import { execFileSync } from "node:child_process";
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
  appendFileSync(process.env.GITHUB_ENV, `AUDIT_COOKIE=${cookie}\nAUDIT_EMAIL=${winnerEmail}\n`);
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
const createdApplicationIds = [];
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
    if (response.status === 201) {
      created += 1;
      const body = await response.json().catch(() => null);
      if (body?.id) createdApplicationIds.push(body.id);
    }
    lastStatus = response.status;
  }
}
record(
  "application quota accepts 25 and refuses the 26th",
  created === 25 && lastStatus === 409,
  `${created} created, 26th answered ${lastStatus}`,
);

// Free the quota again so the later fixtures can create their own applications.
for (const applicationId of createdApplicationIds) {
  await fetch(`${base}/api/applications/${applicationId}`, {
    method: "DELETE",
    headers: authHeaders(),
  }).catch(() => undefined);
}
const applicationCleanupDeadline = Date.now() + 2 * 60_000;
while (Date.now() < applicationCleanupDeadline) {
  const response = await fetch(`${base}/api/applications`, { headers: { cookie } });
  const body = await response.json().catch(() => null);
  const remaining = (body?.applications ?? []).filter((entry) =>
    entry.name.startsWith("Audit app"),
  );
  if (remaining.length === 0) break;
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}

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

// 5. Organization teardown: a second organization carries a project and the
//    guided example, and deleting it must remove them from the panel and the
//    example's managed containers from the host.
const teardownSlug = `audit-teardown-${stamp}`;
const teardownCreateResponse = await fetch(`${base}/api/auth/organization/create`, {
  method: "POST",
  headers: authHeaders(),
  body: JSON.stringify({ name: "Audit teardown", slug: teardownSlug }),
});
const teardownOrganization = teardownCreateResponse.ok
  ? await teardownCreateResponse.json().catch(() => null)
  : null;
const teardownOrganizationId = teardownOrganization?.id;
record(
  "a second organization is created",
  teardownCreateResponse.ok && Boolean(teardownOrganizationId),
  `status ${teardownCreateResponse.status}`,
);

let teardownActiveStatus = "not attempted";
let teardownActiveOk = false;
if (teardownOrganizationId) {
  const response = await fetch(`${base}/api/auth/organization/set-active`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ organizationId: teardownOrganizationId }),
  });
  teardownActiveStatus = String(response.status);
  teardownActiveOk = response.ok;
}
record(
  "the session switches to the second organization",
  teardownActiveOk,
  `status ${teardownActiveStatus}`,
);

let teardownEnvironmentId;
let teardownProjectStatus = "not attempted";
if (teardownOrganizationId && teardownActiveOk) {
  const response = await fetch(`${base}/api/projects`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ name: `Teardown ${stamp}` }),
  });
  teardownProjectStatus = String(response.status);
  const createdProject = response.ok ? await response.json().catch(() => null) : null;
  const listResponse = await fetch(`${base}/api/projects`, { headers: { cookie } });
  const listBody = await listResponse.json().catch(() => null);
  teardownEnvironmentId = listBody?.projects?.find((entry) => entry.id === createdProject?.id)
    ?.environments?.[0]?.id;
}
record(
  "a project in the second organization has an environment",
  Boolean(teardownEnvironmentId),
  `status ${teardownProjectStatus}`,
);

let teardownExampleStatus = "not started";
if (teardownOrganizationId && teardownActiveOk) {
  const teardownExampleUrl = `${base}/api/deployments/example?organization=${teardownOrganizationId}`;
  await fetch(teardownExampleUrl, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ previousId: null }),
  });
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    const response = await fetch(teardownExampleUrl, { headers: { cookie } });
    const body = await response.json().catch(() => null);
    teardownExampleStatus = body?.deployment?.status ?? `missing (${response.status})`;
    if (teardownExampleStatus === "running" || teardownExampleStatus === "failed") break;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
}
record(
  "the guided example deploys in the second organization",
  teardownExampleStatus === "running",
  `status ${teardownExampleStatus}`,
);

function managedContainerIds() {
  try {
    const output = execFileSync(
      "sudo",
      ["docker", "ps", "-a", "--filter", "label=enerthya.managed=true", "--format", "{{.ID}}"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return new Set(
      output
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    );
  } catch {
    return null;
  }
}

const managedBefore = teardownExampleStatus === "running" ? managedContainerIds() : null;

let teardownDeleteStatus = "not attempted";
let teardownDeleteOk = false;
if (teardownOrganizationId) {
  const response = await fetch(`${base}/api/auth/organization/delete`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ organizationId: teardownOrganizationId }),
  });
  teardownDeleteStatus = String(response.status);
  teardownDeleteOk = response.ok;
}
record("the second organization is deleted", teardownDeleteOk, `status ${teardownDeleteStatus}`);

let teardownStillListed = Boolean(teardownOrganizationId);
let teardownListStatus = "not attempted";
if (teardownOrganizationId && teardownDeleteOk) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${base}/api/auth/organization/list`, { headers: { cookie } });
    teardownListStatus = String(response.status);
    const body = await response.json().catch(() => null);
    const organizations = Array.isArray(body) ? body : (body?.organizations ?? []);
    teardownStillListed = organizations.some((entry) => entry.id === teardownOrganizationId);
    if (!teardownStillListed) break;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}
record(
  "the deleted organization leaves the organization list",
  Boolean(teardownOrganizationId) && teardownDeleteOk && !teardownStillListed,
  `listed after delete: ${teardownStillListed} (status ${teardownListStatus})`,
);

// Deleting the active organization clears the session's active org. Later
// validation steps still work against the first organization, so point the
// session back before this script ends.
if (teardownDeleteOk && organizationId) {
  const restored = await fetch(`${base}/api/auth/organization/set-active`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify({ organizationId }),
  });
  record("the session returns to the first organization", restored.ok, `status ${restored.status}`);
}

let teardownContainersAfter = null;
let teardownContainersRemoved = 0;
if (managedBefore && managedBefore.size > 0) {
  const deadline = Date.now() + 2 * 60_000;
  while (Date.now() < deadline) {
    teardownContainersAfter = managedContainerIds();
    if (!teardownContainersAfter) break;
    teardownContainersRemoved = [...managedBefore].filter(
      (id) => !teardownContainersAfter.has(id),
    ).length;
    if (teardownContainersRemoved > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}
if (managedBefore && managedBefore.size > 0 && teardownContainersAfter) {
  record(
    "organization teardown removes its managed containers",
    teardownContainersRemoved > 0,
    `${teardownContainersRemoved} of ${managedBefore.size} removed`,
  );
} else if (teardownExampleStatus === "running") {
  console.log("SKIP managed container teardown check: no comparable managed containers");
}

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
