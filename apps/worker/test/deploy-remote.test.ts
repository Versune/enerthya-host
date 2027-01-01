import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The remote path of a deployment: the transport, the health-check tunnel and
 * the rollback guard. The SSH and the Docker API are mocked here; the
 * protocol itself is exercised in `packages/core/test/transport.test.ts`
 * against a real `ssh2.Server`.
 */

type FakeClient = {
  getContainer: (key: string) => {
    inspect: () => Promise<unknown>;
    remove: (options?: { force?: boolean }) => Promise<unknown>;
  };
};

const state = vi.hoisted(() => ({
  target: {} as Record<string, unknown>,
  servers: {} as Record<string, Record<string, unknown>>,
  /** One entry per `connectServerRuntime` call, in order. */
  clients: [] as unknown[],
  connects: [] as Array<{ id?: string; host?: string } | null>,
  tunnels: [] as Array<{ target: { id?: string } | null; port: number }>,
  tunnelClosed: 0,
  evicted: [] as string[],
  calls: [] as string[],
  logs: [] as string[],
  transitions: [] as Array<{ to: string; error?: string }>,
  /** Set by a test to make the health check fail as a closed channel does. */
  healthyError: undefined as string | undefined,
  proxyRefusal: undefined as string | undefined,
  /** Kilobytes `df` reports free on the remote host. */
  diskFreeKb: 50_000_000,
}));

function client(name: string, options: { failRemove?: boolean } = {}): FakeClient {
  return {
    getContainer: (key: string) => ({
      inspect: async () => ({ Id: `${name}:${key}` }),
      remove: async () => {
        if (options.failRemove) throw new Error("connection closed");
        state.calls.push(`remove:${key}`);
        return {};
      },
    }),
  };
}

vi.mock("@enerthya/core/crypto", () => ({
  decryptSecret: (value: string) => `plain:${value}`,
  encryptSecret: (value: string) => `enc:${value}`,
}));

vi.mock("@enerthya/core/proxy", async (original) => ({
  ...(await original<typeof import("@enerthya/core/proxy")>()),
  publishRoutes: async () => {
    state.calls.push("publish-routes");
  },
}));

vi.mock("@enerthya/core/transport", () => ({
  runServerCommand: async () =>
    `Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 100000000 1 ${state.diskFreeKb} 50% /`,
  connectServerRuntime: async (target: { id?: string; host?: string } | null) => {
    state.connects.push(target);
    const next = state.clients[state.connects.length - 1] ?? null;
    if (!next) throw new Error("no fake client");
    return {
      kind: "docker",
      address: target ? `ssh://${target.host}` : "/var/run/docker.sock",
      client: next,
    };
  },
  openHealthcheckTunnel: async (target: { id?: string } | null, port: number) => {
    state.tunnels.push({ target, port });
    return {
      url: "http://127.0.0.1:45678",
      port: 45678,
      close: async () => {
        state.tunnelClosed += 1;
      },
    };
  },
  closeServerRuntime: async (id: string) => {
    state.evicted.push(id);
  },
}));

vi.mock("@enerthya/core/runtime", () => ({
  ContainerStoppedError: class extends Error {},
  readContainerOutput: async () => [],
  readServerCapacity: async () => ({ memoryBytes: 8 * 1024 ** 3, cpus: 4 }),
  countRestarts: async () => 0,
  whyContainerStopped: async () => null,
  containerName: (slug: string, id: string) => `enerthya-${slug}-${id.slice(0, 8)}`,
  createAndStart: async () => {
    state.calls.push("create");
    return { id: "new-container", hostPort: 8080 };
  },
  imageExists: async () => true,
  listApplicationContainers: async () => [
    { id: "old-container", state: "running", labels: { "enerthya.service": "web" } },
  ],
  missingRuntimeMessage: () => "no runtime",
  stopAndRemove: async (_client: unknown, id: string) => {
    state.calls.push(`stop:${id}`);
  },
  waitForHealthy: async (url: string) => {
    state.calls.push(`health:${url}`);
    if (state.healthyError) throw new Error(state.healthyError);
  },
  waitForContainerHealthy: async () => undefined,
  buildImage: async () => undefined,
  pullImage: async () => undefined,
  ensureNetwork: async () => undefined,
  ensureVolume: async () => undefined,
  removeNetwork: async () => undefined,
  removeVolume: async () => undefined,
}));

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectDeploymentTarget: async () => state.target,
  selectDeployServer: async (_db: unknown, id: string) => state.servers[id] ?? null,
  selectSteps: async () => [],
  selectEncryptedEnvVars: async () => [],
  transitionDeployment: async (
    _db: unknown,
    _id: string,
    _from: string[],
    to: string,
    patch?: { error?: string },
  ) => {
    state.transitions.push({ to, error: patch?.error });
    state.calls.push(`transition:${to}`);
    return true;
  },
  appendDeploymentLog: async (_db: unknown, _id: string, line: string) => {
    state.logs.push(line);
  },
  recordStep: async () => undefined,
  setDeploymentRuntime: async () => undefined,
  setDeploymentSource: async () => undefined,
  insertDeploymentServices: async () => undefined,
  recordDeploymentService: async () => undefined,
  applicationHasDomains: async () => true,
  selectDomainRoutes: async () => [],
  withApplicationLock: async (_db: unknown, _app: string, run: () => Promise<unknown>) => ({
    locked: true as const,
    value: await run(),
  }),
  withAdvisoryLock: async (_db: unknown, _key: string, run: () => Promise<unknown>) => ({
    locked: true as const,
    value: await run(),
  }),
  startDeploymentAttempt: async () => ({ id: "attempt-1", attempt: 1 }),
  heartbeatDeploymentAttempt: async () => undefined,
  finishDeploymentAttempt: async () => undefined,
  selectDeploymentStatus: async () => "running",
}));

vi.mock("../src/remote-proxies", () => ({
  publishServerRoutes: async (id: string) => {
    state.calls.push(`publish-server:${id}`);
    if (state.proxyRefusal) throw new Error(state.proxyRefusal);
  },
  requestRemoteProxyUpdate: () => state.calls.push("update-proxies"),
}));
vi.mock("../src/port-sync", () => ({ syncPublishedPorts: async () => undefined }));
vi.mock("../src/handover", () => ({
  letRequestsFinish: async () => {
    state.calls.push("drain");
  },
  pausePreviousVersion: async () => undefined,
  resumePreviousVersion: async () => false,
}));
vi.mock("../src/environment-network", () => ({
  applicationNetworks: async () => ["enerthya-env-env_1"],
}));
vi.mock("../src/notify", () => ({ notifyFailure: async () => undefined }));
vi.mock("../src/naming", () => ({ imageTagFor: (slug: string, id: string) => `${slug}:${id}` }));

const { runDeployment } = await import("../src/deploy");

/** The error a failed SSH channel produces through dockerode. */
const CONNECTION_LOST = "Client is closed";

const remoteServer = (id: string, host: string) => ({
  id,
  name: `edge-${id}`,
  host,
  port: 22,
  username: "root",
  isLocal: false,
  status: "ready",
  runtime: "docker",
  socketPath: "/var/run/docker.sock",
  lastProbeAt: new Date(),
  dockerVersion: "29.0.1",
  hostKeyFingerprint: "SHA256:pinned",
  servesDomains: false,
  privateKeyEncrypted: "ciphertext",
});

function target(overrides: Record<string, unknown> = {}) {
  return {
    deploymentId: "dep_1",
    applicationId: "app_1",
    applicationName: "storefront",
    applicationSlug: "storefront",
    environmentId: "env_1",
    sourceType: "image" as const,
    kind: "web" as const,
    volumes: null,
    memoryMb: 512,
    cpuMillis: 1000,
    gitUrl: null,
    gitBranch: "main",
    dockerImage: "nginx:1.28-alpine",
    buildType: "dockerfile" as const,
    port: 3000,
    healthcheckPath: "/",
    presetImage: null,
    deployKeyEncrypted: null,
    deploymentServerId: "srv_remote",
    applicationServerId: "srv_remote",
    rollbackServerId: null,
    rollbackOfId: null,
    ...overrides,
  };
}

function lastFailure(): string | undefined {
  return state.transitions.filter((transition) => transition.to === "failed").at(-1)?.error;
}

describe("runDeployment — a remote host", () => {
  beforeEach(() => {
    state.target = target();
    state.servers = { srv_remote: remoteServer("srv_remote", "10.0.0.5") };
    state.clients = [client("first")];
    state.connects.length = 0;
    state.tunnels.length = 0;
    state.tunnelClosed = 0;
    state.evicted.length = 0;
    state.calls.length = 0;
    state.logs.length = 0;
    state.transitions.length = 0;
    state.healthyError = undefined;
    state.diskFreeKb = 50_000_000;
    state.proxyRefusal = undefined;
    process.env.CADDY_ADMIN_URL = "http://127.0.0.1:2019";
  });

  it("connects to the deployment's server and polls health through the tunnel", async () => {
    await runDeployment("dep_1");

    // The worker decrypted the key and kept the pinned host key.
    expect(state.connects[0]).toMatchObject({
      id: "srv_remote",
      host: "10.0.0.5",
      username: "root",
      privateKey: "plain:ciphertext",
      expectedHostKey: "SHA256:pinned",
      socketPath: "/var/run/docker.sock",
    });

    // The container's port is published on that host's loopback; the poll went
    // through the tunnel, not to 127.0.0.1:8080 of this machine.
    expect(state.tunnels).toEqual([
      { target: expect.objectContaining({ id: "srv_remote" }), port: 8080 },
    ]);
    expect(state.calls).toContain("health:http://127.0.0.1:45678/");
    expect(state.calls).not.toContain("health:http://127.0.0.1:8080/");
    expect(state.tunnelClosed).toBe(1);

    // The previous container was stopped by label on that same runtime.
    const stopped = state.calls.indexOf("stop:old-container");
    expect(stopped).toBeGreaterThan(-1);
    expect(state.calls.indexOf("transition:running")).toBeLessThan(stopped);

    // This server was not asked to serve domains, and the log says what to do.
    // The local table is republished so a route left here is withdrawn.
    expect(state.calls).toContain("publish-routes");
    expect(state.calls).not.toContain("publish-server:srv_remote");
    expect(state.logs.some((line) => line.includes("edge-srv_remote does not serve domains"))).toBe(
      true,
    );
    expect(lastFailure()).toBeUndefined();
  });

  it("moves the traffic on that server before the previous container stops", async () => {
    state.servers.srv_remote = { ...remoteServer("srv_remote", "10.0.0.5"), servesDomains: true };
    await runDeployment("dep_1");

    const published = state.calls.indexOf("publish-server:srv_remote");
    expect(published).toBeGreaterThan(state.calls.indexOf("transition:running"));
    expect(published).toBeLessThan(state.calls.indexOf("stop:old-container"));
    expect(lastFailure()).toBeUndefined();
  });

  it("keeps the previous container when that server's proxy refuses the route", async () => {
    state.servers.srv_remote = { ...remoteServer("srv_remote", "10.0.0.5"), servesDomains: true };
    state.proxyRefusal = "Port 443 is already in use on this server.";
    await runDeployment("dep_1");

    expect(lastFailure()).toContain("The proxy of edge-srv_remote did not accept the new route");
    expect(lastFailure()).toContain("Port 443 is already in use");
    expect(state.calls).not.toContain("stop:old-container");
    expect(state.calls.at(-1)).not.toBe("publish-server:srv_remote");
    expect(state.calls).toContain("update-proxies");
  });

  it("refuses a rollback whose image was built on another host", async () => {
    state.servers.srv_old = remoteServer("srv_old", "10.0.0.9");
    state.target = target({
      presetImage: "storefront:dep_0",
      rollbackOfId: "dep_0",
      rollbackServerId: "srv_old",
    });

    await runDeployment("dep_1");

    expect(lastFailure()).toMatch(/was built on another server/);
    // Nothing was pulled, started or even connected to: the guard runs first.
    expect(state.calls).not.toContain("create");
    expect(state.connects).toEqual([]);
    expect(state.transitions.map((entry) => entry.to)).not.toContain("running");
  });

  it("refuses a server without the disk a pull needs, before anything is created", async () => {
    state.diskFreeKb = 500_000;

    await runDeployment("dep_1");

    expect(lastFailure()).toMatch(/has 0\.5 GB free where Docker keeps its images/);
    expect(state.calls).not.toContain("create");
    expect(state.calls).not.toContain("stop:old-container");
    expect(state.transitions.map((entry) => entry.to)).not.toContain("running");
  });

  it("accepts a rollback on the host the image was built on", async () => {
    state.target = target({
      presetImage: "storefront:dep_0",
      rollbackOfId: "dep_0",
      rollbackServerId: "srv_remote",
    });

    await runDeployment("dep_1");

    expect(lastFailure()).toBeUndefined();
    expect(state.calls).toContain("create");
    expect(state.transitions.map((entry) => entry.to)).toContain("running");
  });

  it("fails with the SSH error, keeps the previous container, and removes the half-created one", async () => {
    // The deploy starts the container, then the connection dies before the
    // health check can answer.
    state.healthyError = CONNECTION_LOST;
    state.clients = [client("dead", { failRemove: true }), client("fresh")];

    await runDeployment("dep_1");

    expect(lastFailure()).toContain(CONNECTION_LOST);
    // The old container was never stopped, and the new one is not serving.
    expect(state.calls).not.toContain("stop:old-container");
    expect(state.transitions.map((entry) => entry.to)).not.toContain("running");

    // Cleanup evicted the dead client, reconnected and removed the container
    // it had created — by its deterministic name, on the fresh connection.
    expect(state.evicted).toContain("srv_remote");
    expect(state.connects.length).toBe(2);
    expect(state.calls).toContain("remove:enerthya-storefront-dep_1");
    expect(state.logs.some((line) => line.includes("Removed the half-created container"))).toBe(
      true,
    );
  });

  it("records that a container may remain when the host cannot be reached again", async () => {
    state.healthyError = CONNECTION_LOST;
    // The second connect fails: the tunnel is gone for good.
    state.clients = [client("dead", { failRemove: true })];

    await runDeployment("dep_1");

    expect(lastFailure()).toContain(CONNECTION_LOST);
    expect(state.connects.length).toBe(2);
    expect(state.logs.some((line) => line.includes("may still exist on 10.0.0.5"))).toBe(true);
    expect(state.transitions.map((entry) => entry.to)).toContain("failed");
  });

  it("keeps deploying locally when the application has no server", async () => {
    state.target = target({ deploymentServerId: null, applicationServerId: null });

    await runDeployment("dep_1");

    expect(state.connects).toEqual([null]);
    expect(state.tunnels).toEqual([{ target: null, port: 8080 }]);
    expect(lastFailure()).toBeUndefined();
  });
});
