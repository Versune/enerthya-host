import { hashCliLoginCode } from "@enerthya/core/cli-login-code";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Role = "owner" | "admin" | "member";

const state = vi.hoisted(() => ({
  context: null as null | {
    session: { user: { id: string }; session: { activeOrganizationId: string } };
    organization: { id: string; name: string; slug: string };
    role: "owner" | "admin" | "member";
  },
  inserted: [] as Record<string, unknown>[],
  consumed: null as null | {
    userId: string;
    organizationId: string;
    canDeploy: boolean;
    days: number;
  },
  role: "admin" as Role | null,
  keyResult: "eak_test_key" as string | null,
  keyThrows: null as Error | null,
  consumeCalls: [] as string[],
  memberRoleCalls: [] as unknown[][],
  createKeyCalls: [] as unknown[][],
}));

vi.mock("@/lib/current-org", () => ({
  currentOrganization: async () => state.context,
}));

vi.mock("@/lib/access-keys", () => ({
  createAccessKey: async (...args: unknown[]) => {
    state.createKeyCalls.push(args);
    if (state.keyThrows) throw state.keyThrows;
    return state.keyResult;
  },
}));

vi.mock("@enerthya/db", async (original) => ({
  ...(await original<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  createCliLoginCode: async (_db: unknown, values: Record<string, unknown>) => {
    state.inserted.push(values);
  },
  consumeCliLoginCode: async (_db: unknown, codeHash: string) => {
    state.consumeCalls.push(codeHash);
    return state.consumed;
  },
  getMemberRole: async (_db: unknown, organizationId: string, userId: string) => {
    state.memberRoleCalls.push([organizationId, userId]);
    return state.role;
  },
}));

import { POST as authorize } from "@/app/api/cli/authorize/route";
import { POST as token } from "@/app/api/cli/token/route";
import { safeNextPath } from "@/lib/next-path";
import { QuotaExceededError } from "@/lib/quota";
import { cliLoginAuthorizeSchema, cliLoginTokenSchema } from "@/lib/validation/cli-login";

const callback = "http://127.0.0.1:43123/callback";
const stateValue = "A".repeat(43);

const member = {
  session: { user: { id: "user_1" }, session: { activeOrganizationId: "org_1" } },
  organization: { id: "org_1", name: "Acme", slug: "acme" },
  role: "member" as const,
};

const owner = { ...member, role: "owner" as const };
const admin = { ...member, role: "admin" as const };

function post(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  state.context = null;
  state.inserted.length = 0;
  state.consumed = null;
  state.role = "admin";
  state.keyResult = "eak_test_key";
  state.keyThrows = null;
  state.consumeCalls.length = 0;
  state.memberRoleCalls.length = 0;
  state.createKeyCalls.length = 0;
});

describe("safeNextPath", () => {
  it("keeps a same-origin relative path", () => {
    expect(safeNextPath("/cli-login?callback=a&state=b")).toBe("/cli-login?callback=a&state=b");
    expect(safeNextPath("/")).toBe("/");
  });

  it("falls back to the dashboard for anything else", () => {
    expect(safeNextPath(undefined)).toBe("/");
    expect(safeNextPath(["a", "b"])).toBe("/");
    expect(safeNextPath("/a")).toBe("/a");
    expect(safeNextPath("https://evil.test/x")).toBe("/");
    expect(safeNextPath("//evil.test")).toBe("/");
    expect(safeNextPath("/\\evil")).toBe("/");
    expect(safeNextPath("/a\nb")).toBe("/");
    expect(safeNextPath("/a\rb")).toBe("/");
    expect(safeNextPath("")).toBe("/");
  });
});

describe("cli login schemas", () => {
  it("accepts a loopback callback, a 43-character state and 30 days", () => {
    const parsed = cliLoginAuthorizeSchema.safeParse({ callback, state: stateValue, days: 30 });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.canDeploy).toBe(false);
      expect(parsed.data.state).toBe(stateValue);
    }
  });

  it("refuses callbacks that are not loopback HTTP on /callback", () => {
    for (const bad of [
      "https://127.0.0.1:43123/callback",
      "http://localhost:43123/callback",
      "http://evil.test:43123/callback",
      "http://127.0.0.1:43123/not-callback",
      "http://127.0.0.1/callback",
      "http://user:pass@127.0.0.1:43123/callback",
      "http://127.0.0.1:43123/callback?x=1",
    ]) {
      const parsed = cliLoginAuthorizeSchema.safeParse({
        callback: bad,
        state: stateValue,
        days: 30,
      });
      expect(parsed.success).toBe(false);
    }
  });

  it("refuses a state with the wrong length or characters", () => {
    for (const bad of ["A".repeat(42), "A".repeat(44), `${"A".repeat(42)}!`, ""]) {
      const parsed = cliLoginAuthorizeSchema.safeParse({ callback, state: bad, days: 30 });
      expect(parsed.success).toBe(false);
    }
  });

  it("refuses a lifetime that is not offered", () => {
    for (const days of [1, 15, 400]) {
      const parsed = cliLoginAuthorizeSchema.safeParse({ callback, state: stateValue, days });
      expect(parsed.success).toBe(false);
    }
  });

  it("validates the token code", () => {
    expect(cliLoginTokenSchema.safeParse({ code: "abc" }).success).toBe(true);
    expect(cliLoginTokenSchema.safeParse({ code: "" }).success).toBe(false);
    expect(cliLoginTokenSchema.safeParse({}).success).toBe(false);
  });
});

describe("POST /api/cli/authorize", () => {
  it("answers 401 without a session", async () => {
    const response = await authorize(post("http://panel.test/api/cli/authorize", {}));
    expect(response.status).toBe(401);
    expect(state.inserted).toEqual([]);
  });

  it("answers 403 for a member", async () => {
    state.context = member;
    const response = await authorize(
      post("http://panel.test/api/cli/authorize", {
        callback,
        state: stateValue,
        days: 30,
      }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Your role cannot authorize the CLI" });
    expect(state.inserted).toEqual([]);
  });

  it("answers 400 for an invalid callback or state", async () => {
    state.context = owner;
    const badCallback = await authorize(
      post("http://panel.test/api/cli/authorize", {
        callback: "https://evil.test/callback",
        state: stateValue,
        days: 30,
      }),
    );
    expect(badCallback.status).toBe(400);
    expect(await badCallback.json()).toEqual({
      error: "Use this command on the machine running the CLI.",
    });

    const badState = await authorize(
      post("http://panel.test/api/cli/authorize", { callback, state: "short", days: 30 }),
    );
    expect(badState.status).toBe(400);
    expect(await badState.json()).toEqual({ error: "This login link is invalid." });
    expect(state.inserted).toEqual([]);
  });

  it("stores only the hash and returns a loopback redirect with code and state", async () => {
    state.context = admin;
    const before = Date.now();
    const response = await authorize(
      post("http://panel.test/api/cli/authorize", {
        callback,
        state: stateValue,
        days: 90,
        canDeploy: true,
      }),
    );
    const after = Date.now();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { redirect: string };
    const redirect = new URL(body.redirect);
    expect(redirect.origin).toBe("http://127.0.0.1:43123");
    expect(redirect.pathname).toBe("/callback");
    expect(redirect.searchParams.get("state")).toBe(stateValue);
    const code = redirect.searchParams.get("code");
    expect(code).toBeTruthy();
    if (!code) return;

    expect(state.inserted).toHaveLength(1);
    const row = state.inserted[0];
    expect(row?.id).toEqual(expect.any(String));
    expect(row?.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.codeHash).not.toBe(code);
    expect(row?.codeHash).toBe(hashCliLoginCode(code));
    expect(row?.userId).toBe("user_1");
    expect(row?.organizationId).toBe("org_1");
    expect(row?.canDeploy).toBe(true);
    expect(row?.days).toBe(90);
    const expiresAt = row?.expiresAt as Date;
    expect(expiresAt.getTime()).toBeGreaterThanOrEqual(before + 5 * 60 * 1000);
    expect(expiresAt.getTime()).toBeLessThanOrEqual(after + 5 * 60 * 1000);
  });
});

describe("POST /api/cli/token", () => {
  it("answers 400 for a malformed body", async () => {
    const response = await token(post("http://panel.test/api/cli/token", {}));
    expect(response.status).toBe(400);
    expect(state.consumeCalls).toEqual([]);
  });

  it("answers 401 for an unknown, expired or used code", async () => {
    state.consumed = null;
    const response = await token(post("http://panel.test/api/cli/token", { code: "some-code" }));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "This login code is unknown, expired or already used.",
    });
    expect(state.consumeCalls).toEqual([hashCliLoginCode("some-code")]);
    expect(state.createKeyCalls).toEqual([]);
  });

  it("creates the CLI access key and returns it once", async () => {
    state.consumed = {
      userId: "user_1",
      organizationId: "org_1",
      canDeploy: true,
      days: 90,
    };
    state.role = "admin";
    state.keyResult = "eak_created";

    const response = await token(post("http://panel.test/api/cli/token", { code: "good-code" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ key: "eak_created" });
    expect(state.memberRoleCalls).toEqual([["org_1", "user_1"]]);
    expect(state.createKeyCalls).toEqual([
      [
        { organizationId: "org_1", userId: "user_1" },
        { name: "enerthya-host CLI", canDeploy: true, days: 90 },
      ],
    ]);
  });

  it("refuses when the member lost the admin role", async () => {
    state.consumed = {
      userId: "user_1",
      organizationId: "org_1",
      canDeploy: false,
      days: 30,
    };
    state.role = "member";
    const response = await token(post("http://panel.test/api/cli/token", { code: "good-code" }));
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Your role cannot authorize the CLI." });
    expect(state.createKeyCalls).toEqual([]);
  });

  it("refuses when the member is gone", async () => {
    state.consumed = {
      userId: "user_1",
      organizationId: "org_1",
      canDeploy: false,
      days: 30,
    };
    state.role = null;
    const response = await token(post("http://panel.test/api/cli/token", { code: "good-code" }));
    expect(response.status).toBe(403);
    expect(state.createKeyCalls).toEqual([]);
  });

  it("refuses a stored lifetime that is no longer offered", async () => {
    state.consumed = {
      userId: "user_1",
      organizationId: "org_1",
      canDeploy: false,
      days: 15,
    };
    const response = await token(post("http://panel.test/api/cli/token", { code: "good-code" }));
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "This login is invalid." });
    expect(state.createKeyCalls).toEqual([]);
  });

  it("answers 403 when the key could not be stored", async () => {
    state.consumed = {
      userId: "user_1",
      organizationId: "org_1",
      canDeploy: false,
      days: 30,
    };
    state.keyResult = null;
    const response = await token(post("http://panel.test/api/cli/token", { code: "good-code" }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Not a member anymore" });
  });

  it("answers 409 when the key quota is reached", async () => {
    state.consumed = {
      userId: "user_1",
      organizationId: "org_1",
      canDeploy: false,
      days: 30,
    };
    state.keyThrows = new QuotaExceededError("Too many keys.");
    const response = await token(post("http://panel.test/api/cli/token", { code: "good-code" }));
    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Too many keys." });
  });
});
