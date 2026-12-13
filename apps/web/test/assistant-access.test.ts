import { generateAccessKey } from "@enerthya/core/access-key";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  holder: null as null | {
    id: string;
    organizationId: string;
    organizationName: string;
    expiresAt: Date;
  },
  asked: [] as unknown[][],
  applications: [] as Record<string, unknown>[],
  failure: null as Error | null,
}));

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
import { MAX_REQUESTS_PER_MINUTE, takeTurn } from "@/lib/mcp/rate-limit";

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
      organizationId: "org_1",
      organizationName: "Acme",
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    state.asked.length = 0;
    state.applications = [];
    state.failure = null;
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

  it("offers only tools that read", async () => {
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
    for (let n = 0; n < MAX_REQUESTS_PER_MINUTE; n += 1) expect(takeTurn("busy", now)).toBe(0);
    expect(takeTurn("busy", now + 10_000)).toBe(50);
    expect(takeTurn("calm", now + 10_000)).toBe(0);
    expect(takeTurn("busy", now + 60_000)).toBe(0);
  });
});
