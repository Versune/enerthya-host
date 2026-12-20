import { generateAccessKey } from "@enerthya/core/access-key";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  holder: null as null | {
    id: string;
    name: string;
    canDeploy: boolean;
    role: "owner" | "admin" | "member";
    organizationId: string;
    organizationName: string;
    expiresAt: Date;
  },
  asked: [] as unknown[][],
  applications: [] as Record<string, unknown>[],
  failure: null as Error | null,
  started: [] as unknown[][],
  refusal: null as Error | null,
}));

vi.mock("@/lib/application-backups", () => ({
  requestApplicationRestore: async (...args: unknown[]) => {
    state.started.push(["restore", ...args]);
    return "b1";
  },
}));

vi.mock("@/lib/deployments", async (original) => {
  const start =
    (what: string) =>
    async (...args: unknown[]) => {
      state.started.push([what, ...args]);
      if (state.refusal) throw state.refusal;
      return "d1";
    };
  return {
    ...(await original<typeof import("@/lib/deployments")>()),
    startDeployment: start("deploy"),
    startRollback: start("rollback"),
  };
});

vi.mock("@enerthya/db", async (original) => ({
  ...(await original<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectAccessKeyHolder: async (_db: unknown, hash: string) => {
    state.asked.push(["holder", hash]);
    return state.holder;
  },
  touchAccessKey: async () => {
    throw new Error("read-only replica");
  },
  selectApplications: async (_db: unknown, organizationId: string) => {
    state.asked.push(["applications", organizationId]);
    if (state.failure) throw state.failure;
    return state.applications;
  },
  selectLatestDeployments: async () => [],
  selectApplication: async (_db: unknown, organizationId: string, id: string) => {
    state.asked.push(["application", organizationId, id]);
    return null;
  },
}));

import { POST } from "@/app/api/mcp/route";
import { DeploymentQuotaError, QueueUnavailableError } from "@/lib/deployments";
import { ACTIONS, REQUESTS, takeTurn } from "@/lib/mcp/rate-limit";

const { key, hash } = generateAccessKey();

function send(method: string, params: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("https://panel.test/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${key}`,
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
}

type Answer = {
  result: {
    isError?: boolean;
    content: { text: string }[];
    tools: { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[];
  };
};

/** Clients from 2025 get the one answer as an event; newer ones as plain JSON. */
async function body(response: Response): Promise<Answer> {
  const text = await response.text();
  return JSON.parse(text.startsWith("{") ? text : (/^data: (.+)$/m.exec(text)?.[1] ?? "null"));
}

const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await body(await send("tools/call", { name, arguments: args }))).result;

describe("the address an assistant reads from", () => {
  beforeEach(() => {
    state.holder = {
      id: crypto.randomUUID(),
      name: "Laptop",
      canDeploy: false,
      role: "admin",
      organizationId: "org_1",
      organizationName: "Acme",
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    state.asked.length = 0;
    state.applications = [];
    state.failure = null;
    state.started.length = 0;
    state.refusal = null;
  });

  it("answers 401 without a key, and with one it does not know", async () => {
    expect((await send("tools/list", {}, { authorization: "" })).status).toBe(401);
    expect((await send("tools/list", {}, { authorization: "Bearer guess" })).status).toBe(401);
    expect(state.asked).toEqual([]);

    state.holder = null;
    const response = await send("tools/list", {});
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
    expect(state.asked).toEqual([["holder", hash]]);
  });

  it("does not take the session cookie for a key", async () => {
    const response = await send(
      "tools/list",
      {},
      { authorization: "", cookie: "better-auth.session_token=anything" },
    );
    expect(response.status).toBe(401);
  });

  it("offers a key that reads only tools that read", async () => {
    const { tools } = (await body(await send("tools/list", {}))).result;
    expect(tools.map((tool) => tool.name)).toEqual([
      "list_applications",
      "get_application",
      "list_deployments",
      "get_deployment",
      "read_application_output",
      "list_domains",
      "list_databases",
      "list_backups",
      "list_application_backups",
    ]);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }
  });

  it("takes the organization from the key, never from what is asked", async () => {
    await call("list_applications", { organization_id: "org_2" });
    const refused = await call("get_application", { application_id: "a9" });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toBe("There is no application with this id.");
    expect(state.asked.filter(([what]) => what !== "holder")).toEqual([
      ["applications", "org_1"],
      ["application", "org_1", "a9"],
    ]);
  });

  it("leaves credentials out of a repository address", async () => {
    state.applications = [
      {
        id: "a1",
        name: "shop",
        sourceType: "git",
        gitUrl: "https://ana:ghp_secret@github.com/acme/shop.git",
        gitBranch: "main",
      },
    ];
    const answer = (await call("list_applications")).content[0]?.text ?? "";
    expect(answer).toContain("https://github.com/acme/shop.git (main)");
    expect(answer).not.toContain("ghp_secret");
  });

  it("keeps an unexpected error in the panel's log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.failure = new Error("select … from application at 10.0.0.5");
    const answer = await call("list_applications");
    expect(answer.isError).toBe(true);
    expect(answer.content[0]?.text).not.toContain("10.0.0.5");
    expect(log).toHaveBeenCalledWith("mcp: list_applications failed", state.failure);
    log.mockRestore();
  });

  it("slows down one key without touching another", async () => {
    const now = Date.now();
    for (let n = 0; n < REQUESTS.turns; n += 1) expect(takeTurn("busy", REQUESTS, now)).toBe(0);
    expect(takeTurn("busy", REQUESTS, now + 10_000)).toBe(50);
    expect(takeTurn("calm", REQUESTS, now + 10_000)).toBe(0);
    expect(takeTurn("busy", REQUESTS, now + 60_000)).toBe(0);
  });

  describe("a key that may deploy", () => {
    const allow = (change: Partial<NonNullable<typeof state.holder>> = {}) => {
      if (state.holder) state.holder = { ...state.holder, canDeploy: true, ...change };
    };
    const names = async () =>
      (await body(await send("tools/list", {}))).result.tools.map((tool) => tool.name);

    it("gets three more tools, marked as replacing what runs", async () => {
      allow();
      const { tools } = (await body(await send("tools/list", {}))).result;
      const acts = tools.filter((tool) => !tool.annotations.readOnlyHint);
      expect(acts.map((tool) => tool.name)).toEqual([
        "deploy_application",
        "roll_back_application",
        "restore_application_backup",
      ]);
      for (const tool of acts) expect(tool.annotations.destructiveHint).toBe(true);
    });

    it("loses them with the role of the person who made it", async () => {
      allow({ role: "member" });
      expect(await names()).not.toContain("deploy_application");
      await call("deploy_application", { application_id: "a1" });
      expect(state.started).toEqual([]);
    });

    it("cannot be called by a key that only reads", async () => {
      await call("deploy_application", { application_id: "a1" });
      await call("roll_back_application", { application_id: "a1" });
      await call("restore_application_backup", { backup_id: "b1" });
      expect(state.started).toEqual([]);
    });

    it("refuses a restore without explicit confirmation", async () => {
      allow();
      const answer = await call("restore_application_backup", { backup_id: "b1" });
      expect(answer.isError).toBe(true);
      expect(state.started).toEqual([]);
    });

    it("queues a restore in the key's organization", async () => {
      allow();
      const answer = await call("restore_application_backup", { backup_id: "b1", confirm: true });
      expect(JSON.parse(answer.content[0]?.text ?? "{}")).toMatchObject({
        id: "b1",
        restoreState: "queued",
      });
      expect(state.started).toContainEqual(["restore", "org_1", "b1"]);
    });

    it("starts in the key's organization, and says who asked", async () => {
      allow();
      const answer = await call("deploy_application", { application_id: "a1" });
      expect(JSON.parse(answer.content[0]?.text ?? "{}")).toMatchObject({
        deployment: "d1",
        status: "queued",
      });
      await call("roll_back_application", { application_id: "a1" });
      const who = 'an assistant with the access key "Laptop"';
      expect(state.started).toEqual([
        ["deploy", "org_1", "a1", who],
        ["rollback", "org_1", "a1", who],
      ]);
    });

    it("passes on a refusal the panel would show, and hides the rest", async () => {
      allow();
      state.refusal = new DeploymentQuotaError("This organization already has a deployment.");
      const busy = await call("deploy_application", { application_id: "a1" });
      expect(busy).toMatchObject({ isError: true, content: [{ text: state.refusal.message }] });

      state.refusal = new QueueUnavailableError("connect ECONNREFUSED 10.0.0.5:6379");
      const down = await call("deploy_application", { application_id: "a1" });
      expect(down.content[0]?.text).toBe("The queue is unreachable, so nothing was started.");
    });

    it("stops a loop after ten in an hour, and goes on reading", async () => {
      allow();
      // What was refused did not start, so it does not count.
      state.refusal = new DeploymentQuotaError("This organization already has a deployment.");
      for (let n = 0; n < 3; n += 1) await call("deploy_application", { application_id: "a1" });
      state.refusal = null;
      state.started.length = 0;

      for (let n = 0; n < ACTIONS.turns; n += 1) {
        expect((await call("deploy_application", { application_id: "a1" })).isError).toBeFalsy();
      }
      const refused = await call("roll_back_application", { application_id: "a1" });
      expect(refused.isError).toBe(true);
      expect(refused.content[0]?.text).toContain("60 minutes");
      expect(state.started).toHaveLength(ACTIONS.turns);
      expect((await call("list_applications")).isError).toBeFalsy();
    });
  });
});
