import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const transitions: Array<{ from: string[]; to: string }> = [];

const target = {
  deploymentId: "dep_1",
  applicationId: "app_1",
  applicationName: "storefront",
  applicationSlug: "storefront",
  environmentId: "env_1",
  sourceType: "image" as const,
  kind: "web" as "web" | "service",
  volumes: null,
  memoryMb: 512,
  cpuMillis: 1000,
  gitUrl: null,
  gitBranch: "main",
  dockerImage: "nginx:1.28-alpine",
  buildType: "dockerfile" as const,
  port: 3000,
  healthcheckPath: "/",
  presetImage: "nginx:1.28-alpine",
  deployKeyEncrypted: null,
};

/** What the runtime says about the new container, one answer per look. */
const inspect = vi.fn(async (): Promise<unknown> => null);
const publishRoutes = vi.fn();
const stopAndRemove = vi.fn(async (_client: unknown, id: string) => {
  calls.push(`stop:${id}`);
});

vi.mock("@enerthya/core/proxy", async (original) => ({
  ...(await original<typeof import("@enerthya/core/proxy")>()),
  publishRoutes: (...args: unknown[]) => publishRoutes(...args),
}));

vi.mock("@enerthya/core/transport", () => ({
  connectServerRuntime: async () => ({
    kind: "docker",
    address: "/var/run/docker.sock",
    client: { getContainer: () => ({ inspect }) },
  }),
  closeServerRuntime: async () => undefined,
  openHealthcheckTunnel: async (_target: unknown, port: number) => ({
    url: `http://127.0.0.1:${port}`,
    close: async () => undefined,
  }),
}));

vi.mock("@enerthya/core/runtime", () => ({
  ContainerStoppedError: class extends Error {},
  readContainerOutput: async () => [],
  readServerCapacity: async () => ({ memoryBytes: 8 * 1024 ** 3, cpus: 4 }),
  countRestarts: async () => 0,
  whyContainerStopped: async () => null,
  containerName: (slug: string, id: string) => `enerthya-${slug}-${id}`,
  createAndStart: async () => {
    calls.push("create");
    return { id: "new-container", hostPort: 8080 };
  },
  imageExists: async () => true,
  listApplicationContainers: async () => [{ id: "old-container", state: "running" }],
  missingRuntimeMessage: () => "no runtime",
  stopAndRemove: (client: unknown, id: string) => stopAndRemove(client, id),
  waitForHealthy: async () => {
    calls.push("healthy");
  },
}));

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectDeploymentTarget: async () => target,
  selectDeployServer: async () => null,
  selectSteps: async () => [],
  selectEncryptedEnvVars: async () => [],
  transitionDeployment: async (_db: unknown, _id: string, from: string[], to: string) => {
    transitions.push({ from, to });
    calls.push(`transition:${to}`);
    return true;
  },
  appendDeploymentLog: async () => undefined,
  recordStep: async (_db: unknown, _id: string, name: string) => {
    calls.push(`step:${name}`);
  },
  setDeploymentRuntime: async () => undefined,
  applicationHasDomains: async () => true,
  selectDomainRoutes: async () => [{ hostname: "storefront.example", port: 8080 }],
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
  publishServerRoutes: async () => undefined,
  requestRemoteProxyUpdate: () => undefined,
}));
vi.mock("../src/port-sync", () => ({ syncPublishedPorts: async () => undefined }));
vi.mock("../src/handover", () => ({
  letRequestsFinish: async () => {
    calls.push("drain");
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

describe("runDeployment — the swap", () => {
  beforeEach(() => {
    calls.length = 0;
    transitions.length = 0;
    publishRoutes.mockReset();
    stopAndRemove.mockClear();
    process.env.CADDY_ADMIN_URL = "http://127.0.0.1:2019";
  });

  it("publishes the route before stopping the previous container", async () => {
    publishRoutes.mockResolvedValue(undefined);
    await runDeployment("dep_1");

    const published = calls.indexOf("transition:running");
    const stoppedOld = calls.indexOf("stop:old-container");
    expect(published).toBeGreaterThanOrEqual(0);
    expect(stoppedOld).toBeGreaterThan(published);
    expect(calls).not.toContain("stop:new-container");
    // the requests it is still answering come first
    expect(calls.indexOf("drain")).toBeGreaterThan(published);
    expect(calls.indexOf("drain")).toBeLessThan(stoppedOld);
    // the swap is recorded before the old container is touched
    expect(calls.indexOf("step:swap")).toBeLessThan(calls.indexOf("stop:old-container"));
  });

  it("keeps the previous container when the proxy refuses the new route", async () => {
    publishRoutes
      .mockRejectedValueOnce(new Error("caddy said no"))
      .mockResolvedValueOnce(undefined);

    await runDeployment("dep_1");

    expect(calls).toContain("stop:new-container");
    expect(calls).not.toContain("stop:old-container");
    // first attempt fails, the failure handler republishes the old routes
    expect(publishRoutes).toHaveBeenCalledTimes(2);
    const failed = transitions.some((t) => t.to === "failed");
    expect(failed).toBe(true);
  });

  it("stops before the container when the row was taken by another run", async () => {
    // The row left `building` while this run was working: it must not create
    // a container it would then have to guess the owner of.
    const db = await import("@enerthya/db");
    const spy = vi
      .spyOn(db, "transitionDeployment")
      .mockImplementation(async (_db, _id, from: string[], to: string) => {
        transitions.push({ from, to });
        calls.push(`transition:${to}`);
        return to !== "deploying";
      });

    publishRoutes.mockResolvedValue(undefined);
    await runDeployment("dep_1");

    expect(calls).not.toContain("create");
    expect(transitions.some((t) => t.to === "failed")).toBe(true);
    spy.mockRestore();
  });
});

describe("runDeployment — a background process", () => {
  /** A container that is running at every look, once it has been created. */
  const runsWith = (restartCount: () => number) =>
    inspect.mockImplementation(async () =>
      calls.includes("create")
        ? {
            State: { Running: true, Restarting: false, Status: "running" },
            RestartCount: restartCount(),
          }
        : null,
    );

  beforeEach(() => {
    calls.length = 0;
    transitions.length = 0;
    publishRoutes.mockReset();
    inspect.mockReset();
    target.kind = "service";
    vi.useFakeTimers();
    return () => {
      vi.useRealTimers();
      target.kind = "web";
      inspect.mockReset();
      inspect.mockResolvedValue(null);
    };
  });

  it("is up once it has run for a while without a restart", async () => {
    runsWith(() => 0);
    const run = runDeployment("dep_1");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(calls).not.toContain("step:health");
    await vi.advanceTimersByTimeAsync(30_000);
    await run;
    expect(calls).toContain("step:health");
    expect(transitions.some((t) => t.to === "running")).toBe(true);
  });

  it("is not up when it runs for a moment between restarts", async () => {
    let looks = 0;
    runsWith(() => Math.floor(looks++ / 4));
    const run = runDeployment("dep_1");
    await vi.advanceTimersByTimeAsync(60_000);
    await run;
    expect(looks).toBeGreaterThan(20);
    expect(transitions.some((t) => t.to === "running")).toBe(false);
    expect(transitions.some((t) => t.to === "failed")).toBe(true);
    expect(calls).not.toContain("stop:old-container");
  });
});
