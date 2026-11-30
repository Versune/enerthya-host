/**
 * External validation of audit leads against an installed panel. Run by the
 * audit-validation CI job on a disposable runner, never against a real install.
 */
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
const [first, second] = await Promise.all([
  signUp(`audit-a-${stamp}@example.test`),
  signUp(`audit-b-${stamp}@example.test`),
]);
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
