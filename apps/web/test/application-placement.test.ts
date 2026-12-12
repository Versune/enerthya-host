import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Target selection: the posted server id must belong to the organization and
 * carry a recent successful probe, and the choice is recorded on the
 * application and on the deployment row.
 */

const state = vi.hoisted(() => ({
  servers: {} as Record<string, Record<string, unknown>>,
  inserted: null as Record<string, unknown> | null,
  deployments: [] as Array<Record<string, unknown>>,
  enqueued: [] as string[],
  inFlight: 0,
  applicationServerId: "srv_remote" as string | null,
}));

vi.mock("@enerthya/core/crypto", () => ({
  encryptSecret: (value: string) => `enc:${value}`,
  decryptSecret: (value: string) => value.replace(/^enc:/, ""),
}));
vi.mock("@enerthya/core/deploy-key", () => ({
  generateDeployKey: () => ({ privateKey: "deploy-key", publicKey: "ssh-ed25519 AAAA" }),
  publicKeyFromPrivate: () => "ssh-ed25519 AAAA",
}));
vi.mock("@enerthya/core/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/queue")>()),
  enqueueApplicationRemoval: async () => undefined,
  enqueueDeployment: async (_redis: string, id: string) => {
    state.enqueued.push(id);
  },
}));

vi.mock("@enerthya/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/db")>();
  return {
    ...actual,
    getDb: () => ({}),
    environmentBelongsTo: async () => true,
    countApplications: async () => 0,
    applicationSlugTaken: async () => false,
    findServer: async (_db: unknown, _org: string, id: string) => state.servers[id] ?? null,
    insertApplication: async (_db: unknown, values: Record<string, unknown>) => {
      state.inserted = values;
      return "app_new";
    },
    applicationInOrganization: async () => true,
    countInFlightDeployments: async () => state.inFlight,
    insertDeployment: async (_db: unknown, values: Record<string, unknown>) => {
      state.deployments.push(values);
    },
    selectApplicationServer: async () => {
      const id = state.applicationServerId;
      return id ? (state.servers[id] ?? null) : null;
    },
    selectDeployServer: async (_db: unknown, id: string) => state.servers[id] ?? null,
    transitionDeployment: async () => true,
    withAdvisoryLock: async (
      _db: unknown,
      _key: string,
      run: () => Promise<unknown>,
    ): Promise<{ locked: true; value: unknown }> => ({ locked: true, value: await run() }),
  };
});

const { createApplication } = await import("@/lib/applications");
const { startDeployment, TargetUnavailableError } = await import("@/lib/deployments");

const NOW = Date.now();

function server(overrides: Record<string, unknown> = {}) {
  return {
    id: "srv_remote",
    organizationId: "org_1",
    name: "edge-1",
    host: "10.0.0.5",
    port: 22,
    username: "root",
    isLocal: false,
    status: "ready",
    runtime: "docker",
    socketPath: "/var/run/docker.sock",
    lastProbeAt: new Date(NOW - 60_000),
    dockerVersion: "29.0.1",
    hostKeyFingerprint: "SHA256:pinned",
    privateKeyEncrypted: "enc:key",
    ...overrides,
  };
}

const input = {
  name: "Storefront",
  environmentId: "env_1",
  sourceType: "image" as const,
  kind: "web" as const,
  volumes: [],
  dockerImage: "nginx:1.29-alpine",
  gitBranch: "main",
  buildType: "dockerfile" as const,
  port: 80,
  healthcheckPath: "/",
};

describe("createApplication — the server a deployment runs on", () => {
  beforeEach(() => {
    state.servers = { srv_remote: server() };
    state.inserted = null;
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
  });

  it("stores the chosen server on the application", async () => {
    await expect(createApplication("org_1", { ...input, serverId: "srv_remote" })).resolves.toBe(
      "app_new",
    );
    expect(state.inserted?.serverId).toBe("srv_remote");
  });

  it("stores no server when none was chosen, which means this machine", async () => {
    await createApplication("org_1", { ...input, serverId: null });
    expect(state.inserted?.serverId).toBeNull();
  });

  it("refuses a server of another organization", async () => {
    state.servers = {};
    await expect(createApplication("org_1", { ...input, serverId: "srv_other" })).rejects.toThrow(
      /not part of this organization/,
    );
    expect(state.inserted).toBeNull();
  });

  it("refuses a server that has not passed a probe", async () => {
    state.servers.srv_remote = server({ status: "pending", lastProbeAt: null });
    await expect(createApplication("org_1", { ...input, serverId: "srv_remote" })).rejects.toThrow(
      /has not passed a connection test/,
    );
  });

  it("refuses a probe that is no longer recent", async () => {
    state.servers.srv_remote = server({ lastProbeAt: new Date(NOW - 3 * 60 * 60_000) });
    await expect(createApplication("org_1", { ...input, serverId: "srv_remote" })).rejects.toThrow(
      /was last tested/,
    );
  });

  it("refuses a host bind mount on a remote server and names the path", async () => {
    await expect(
      createApplication("org_1", {
        ...input,
        serverId: "srv_remote",
        kind: "service",
        volumes: [{ source: "/data/enerthya/apps/app_1/config.yml", target: "/app/config.yml" }],
      }),
    ).rejects.toThrow(/cannot mount \/data\/enerthya\/apps\/app_1\/config\.yml/);
  });
});

describe("startDeployment — the target is re-checked when the job is queued", () => {
  beforeEach(() => {
    state.servers = { srv_remote: server() };
    state.deployments = [];
    state.enqueued = [];
    state.inFlight = 0;
    state.applicationServerId = "srv_remote";
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
  });

  it("records the server on the deployment row", async () => {
    await startDeployment("org_1", "app_1");
    expect(state.deployments).toHaveLength(1);
    expect(state.deployments[0]?.serverId).toBe("srv_remote");
    expect(state.deployments[0]?.applicationId).toBe("app_1");
    expect(state.enqueued).toHaveLength(1);
  });

  it("refuses to queue when the probe went stale, naming the server", async () => {
    state.servers.srv_remote = server({ lastProbeAt: new Date(NOW - 60 * 60_000) });
    await expect(startDeployment("org_1", "app_1")).rejects.toBeInstanceOf(TargetUnavailableError);
    expect(state.deployments).toEqual([]);
    expect(state.enqueued).toEqual([]);
  });

  it("queues locally when the application has no server row", async () => {
    state.applicationServerId = null;
    await startDeployment("org_1", "app_1");
    expect(state.deployments[0]?.serverId).toBeNull();
  });
});
