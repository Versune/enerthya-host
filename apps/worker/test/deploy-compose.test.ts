import { beforeEach, describe, expect, it, vi } from "vitest";

type Deferred = { promise: Promise<void>; resolve: () => void };

const state = vi.hoisted(() => ({
  compose: "",
  calls: [] as string[],
  transitions: [] as Array<{ from: string[]; to: string; error?: string }>,
  inserted: [] as Array<{ service: string }>,
  services: [] as Array<{
    service: string;
    status: string;
    containerId?: string | null;
    healthcheckUrl?: string | null;
    error?: string | null;
  }>,
  createSpecs: [] as Array<Record<string, unknown>>,
  previous: [] as Array<{ id: string; state: string; labels?: Record<string, string> }>,
  /** Containers this run created, so an inspect by name finds them. */
  containers: {} as Record<
    string,
    {
      Id: string;
      State: { Running: boolean; Status: string; Restarting: boolean };
      NetworkSettings: { Ports: Record<string, Array<{ HostPort: string }>> };
    }
  >,
  /** Volumes already on the host → the application that created each one. */
  volumes: {} as Record<string, string>,
  /** What every container of this run wrote. */
  output: [] as string[],
  /** Lines of the deployment's log. */
  log: [] as string[],
  /** Whether the system stopped a container of this run for its memory. */
  outOfMemory: false,
  /** Whether a previous version was stopped for this deployment. */
  paused: false,
  /** Volumes this application's current containers mount. */
  mounted: [] as string[],
  /** Suffix of a container name `createAndStart` must refuse. */
  failService: null as string | null,
  /** When set, every container health wait blocks until it resolves. */
  gate: null as Deferred | null,
}));

const target = {
  deploymentId: "dep_1",
  applicationId: "app_1",
  applicationName: "storefront",
  applicationSlug: "storefront",
  environmentId: "env_1",
  sourceType: "git" as const,
  kind: "compose" as const,
  volumes: null,
  memoryMb: 512,
  cpuMillis: 1000,
  gitUrl: "https://example.com/storefront.git",
  gitBranch: "main",
  dockerImage: null,
  buildType: "docker-compose" as const,
  port: 3000,
  healthcheckPath: "/",
  presetImage: null,
  deployKeyEncrypted: null,
};

const publishRoutes = vi.fn();

vi.mock("execa", () => ({
  execa: async (command: string, args: string[]) => {
    if (command === "git" && args[0] === "clone") {
      const { writeFile } = await import("node:fs/promises");
      const dir = args[args.length - 1] as string;
      await writeFile(`${dir}/docker-compose.yml`, state.compose);
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (command === "git" && args[0] === "rev-parse") {
      return { exitCode: 0, stdout: "abc123", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  },
}));

vi.mock("@enerthya/core/proxy", async (original) => ({
  ...(await original<typeof import("@enerthya/core/proxy")>()),
  publishRoutes: (...args: unknown[]) => publishRoutes(...args),
}));

vi.mock("@enerthya/core/transport", () => ({
  connectServerRuntime: async () => ({
    kind: "docker",
    address: "/var/run/docker.sock",
    client: {
      getContainer: (key: string) => ({
        inspect: async () =>
          state.containers[key] ??
          Object.values(state.containers).find((entry) => entry.Id === key) ??
          state.previous.find((entry) => entry.id === key) ??
          null,
      }),
    },
  }),
  closeServerRuntime: async () => undefined,
  openHealthcheckTunnel: async (_target: unknown, port: number) => ({
    url: `http://127.0.0.1:${port}`,
    close: async () => undefined,
  }),
}));

vi.mock("@enerthya/core/runtime", () => ({
  ContainerStoppedError: class extends Error {},
  readContainerOutput: async () => state.output,
  readServerCapacity: async () => ({ memoryBytes: 8 * 1024 ** 3, cpus: 4 }),
  countRestarts: async () => 0,
  whyContainerStopped: async () =>
    state.outOfMemory ? { outOfMemory: true, exitCode: 137 } : null,
  containerName: (slug: string, id: string) => `enerthya-${slug}-${id.slice(0, 8)}`,
  createAndStart: async (_client: unknown, spec: Record<string, unknown>) => {
    const name = spec.name as string;
    if (state.failService && name.endsWith(state.failService)) {
      throw new Error(`the runtime refused ${name}`);
    }
    state.calls.push(`create:${name}`);
    state.createSpecs.push(spec);
    state.containers[name] = {
      Id: `new-${name}`,
      State: { Running: true, Status: "running", Restarting: false },
      NetworkSettings: {
        Ports:
          spec.publishPort === false
            ? {}
            : { [`${spec.containerPort}/tcp`]: [{ HostPort: "8080" }] },
      },
    };
    return { id: `new-${name}`, hostPort: 8080 };
  },
  imageExists: async () => false,
  pullImage: async (_client: unknown, reference: string) => {
    state.calls.push(`pull:${reference}`);
  },
  buildImage: async (_client: unknown, _dir: string, tag: string) => {
    state.calls.push(`build:${tag}`);
  },
  ensureNetwork: async (_client: unknown, name: string) => {
    state.calls.push(`network:${name}`);
  },
  inspectVolume: async (_client: unknown, name: string) => {
    const owner = state.volumes[name];
    return owner === undefined ? null : { labels: { "enerthya.application": owner } };
  },
  isVolumeMountedBy: async (_client: unknown, _app: string, name: string) =>
    state.mounted.includes(name),
  ensureVolume: async (_client: unknown, name: string) => {
    state.calls.push(`volume:${name}`);
  },
  removeNetwork: async (_client: unknown, name: string) => {
    state.calls.push(`network-removed:${name}`);
  },
  removeVolume: async (_client: unknown, name: string) => {
    state.calls.push(`volume-removed:${name}`);
  },
  listApplicationContainers: async () => state.previous,
  missingRuntimeMessage: () => "no runtime",
  stopAndRemove: async (_client: unknown, id: string) => {
    state.calls.push(`stop:${id}`);
  },
  waitForHealthy: async () => {
    state.calls.push("http-healthy");
  },
  waitForContainerHealthy: async (_client: unknown, id: string) => {
    state.calls.push(`health:${id}`);
    if (state.gate) await state.gate.promise;
  },
}));

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectDeploymentTarget: async () => target,
  selectDeployServer: async () => null,
  selectSteps: async () => [],
  selectEncryptedEnvVars: async () => [],
  transitionDeployment: async (
    _db: unknown,
    _id: string,
    from: string[],
    to: string,
    patch?: { error?: string },
  ) => {
    state.transitions.push({ from, to, error: patch?.error });
    state.calls.push(`transition:${to}`);
    return true;
  },
  appendDeploymentLog: async (_db: unknown, _id: string, line: string) => {
    state.log.push(line);
  },
  recordStep: async (_db: unknown, _id: string, name: string) => {
    state.calls.push(`step:${name}`);
  },
  setDeploymentRuntime: async () => undefined,
  setDeploymentSource: async () => undefined,
  insertDeploymentServices: async (
    _db: unknown,
    _id: string,
    services: Array<{ service: string }>,
  ) => {
    state.inserted.push(...services);
  },
  recordDeploymentService: async (
    _db: unknown,
    _id: string,
    service: string,
    status: string,
    patch?: {
      containerId?: string | null;
      healthcheckUrl?: string | null;
      error?: string | null;
    },
  ) => {
    state.services.push({ service, status, ...patch });
  },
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
    state.calls.push("drain");
  },
  pausePreviousVersion: async () => {
    state.calls.push("pause-previous");
  },
  resumePreviousVersion: async () => {
    state.calls.push("resume-previous");
    return state.paused;
  },
}));
vi.mock("../src/environment-network", () => ({
  applicationNetworks: async () => ["enerthya-env-env_1"],
}));
vi.mock("../src/notify", () => ({ notifyFailure: async () => undefined }));
vi.mock("../src/naming", () => ({ imageTagFor: (slug: string, id: string) => `${slug}:${id}` }));

const { runDeployment } = await import("../src/deploy");

function failureMessage(): string | undefined {
  return state.transitions.find((transition) => transition.to === "failed")?.error;
}

function serviceRow(service: string): {
  service: string;
  status: string;
  healthcheckUrl?: string | null;
  error?: string | null;
} {
  const row = state.services.filter((entry) => entry.service === service).at(-1);
  if (!row) throw new Error(`no row for ${service}`);
  return row;
}

function createOrder(): string[] {
  return state.calls.filter((call) => call.startsWith("create:")).map((call) => call.slice(7));
}

function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const network = "enerthya-app-storefront-dep_1";

describe("runDeployment — a multi-service compose stack", () => {
  beforeEach(() => {
    state.calls.length = 0;
    state.transitions.length = 0;
    state.inserted.length = 0;
    state.services.length = 0;
    state.createSpecs.length = 0;
    state.volumes = {};
    state.mounted = [];
    state.paused = false;
    state.outOfMemory = false;
    state.output = [];
    state.log.length = 0;
    Object.assign(target, { memoryMb: 512, cpuMillis: 1000 });
    state.previous.length = 0;
    state.containers = {};
    state.failService = null;
    state.gate = null;
    state.compose = "";
    publishRoutes.mockReset();
    publishRoutes.mockResolvedValue(undefined);
    process.env.CADDY_ADMIN_URL = "http://127.0.0.1:2019";
  });

  it("fails a rejected file before anything is created, naming the first issue", async () => {
    state.compose = `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
    deploy:
      replicas: 2
  cache:
    image: redis:7-alpine
`;

    await runDeployment("dep_1");

    const message = failureMessage();
    expect(message).toContain("services.web.deploy");
    expect(message).toContain("swarm deployment settings are not supported");
    expect(createOrder()).toEqual([]);
    expect(state.calls.some((call) => call.startsWith("network:"))).toBe(false);
    expect(state.inserted).toEqual([]);
    expect(state.services).toEqual([]);
  });

  it("creates the network and every volume before the first container", async () => {
    state.compose = `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
    volumes:
      - site-data:/usr/share/nginx/html
  cache:
    image: redis:7-alpine
    volumes:
      - cache-data:/data
`;

    await runDeployment("dep_1");

    const firstCreate = state.calls.findIndex((call) => call.startsWith("create:"));
    expect(firstCreate).toBeGreaterThanOrEqual(0);
    for (const call of [
      `network:${network}`,
      "volume:enerthya-app-app_1-cache-data",
      "volume:enerthya-app-app_1-site-data",
    ]) {
      const at = state.calls.indexOf(call);
      expect(at).toBeGreaterThanOrEqual(0);
      expect(at).toBeLessThan(firstCreate);
    }
  });

  it("starts services in dependency order and keeps a healthcheck-less service at starting", async () => {
    state.compose = `
services:
  web:
    image: nginx:1.29-alpine
    ports:
      - "8080:80"
    depends_on: [api]
  api:
    image: node:24-alpine
    depends_on: [cache]
  cache:
    image: redis:7-alpine
`;

    await runDeployment("dep_1");

    expect(createOrder()).toEqual([
      "enerthya-storefront-dep_1-cache",
      "enerthya-storefront-dep_1-api",
      "enerthya-storefront-dep_1-web",
    ]);
    expect(state.inserted.map((row) => row.service).sort()).toEqual(["api", "cache", "web"]);

    // Two services without a health check only ever report "starting"; the
    // entry reports healthy once its HTTP check passes.
    expect(serviceRow("cache").status).toBe("starting");
    expect(serviceRow("api").status).toBe("starting");
    expect(serviceRow("web").status).toBe("healthy");
    expect(serviceRow("web").healthcheckUrl).toBe("http://127.0.0.1:8080/");

    const specs = state.createSpecs as Array<{
      name: string;
      image: string;
      network: string;
      networkAliases: string[];
      publishPort: boolean;
      labels: Record<string, string>;
    }>;
    expect(specs.map((spec) => spec.image)).toEqual([
      "redis:7-alpine",
      "node:24-alpine",
      "nginx:1.29-alpine",
    ]);
    for (const spec of specs) {
      expect(spec.network).toBe(network);
      expect(spec.labels["enerthya.deployment"]).toBe("dep_1");
    }
    expect(specs[0]?.networkAliases).toEqual(["cache"]);
    expect(specs[0]?.publishPort).toBe(false);
    expect(specs[2]?.publishPort).toBe(true);

    expect(publishRoutes).toHaveBeenCalledTimes(1);
    expect(state.transitions.map((transition) => transition.to)).toContain("running");
  });

  it("builds a tag per service when more than one service builds", async () => {
    state.compose = `
services:
  api:
    build:
      context: .
      dockerfile: docker/Dockerfile
    ports: ["8080:3000"]
    environment:
      NODE_ENV: production
  worker:
    build: ./worker
    depends_on: [api]
`;

    await runDeployment("dep_1");

    expect(state.calls).toContain("build:storefront:dep_1-api");
    expect(state.calls).toContain("build:storefront:dep_1-worker");
    const specs = state.createSpecs as Array<{ image: string; env: string[] }>;
    expect(specs.map((spec) => spec.image)).toEqual([
      "storefront:dep_1-api",
      "storefront:dep_1-worker",
    ]);
    expect(specs[0]?.env).toContain("NODE_ENV=production");
    // Both services built: the row records that before it starts.
    expect(serviceRow("api").status).toBe("healthy");
    expect(
      state.services.some((row) => row.service === "worker" && row.status === "building"),
    ).toBe(true);
  });

  it("waits for a healthy-gated dependency before starting the dependent", async () => {
    state.compose = `
services:
  api:
    image: node:24-alpine
    ports: ["8080:3000"]
    depends_on:
      db:
        condition: service_healthy
  db:
    image: postgres:17-alpine
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 2s
      retries: 5
`;

    state.gate = deferred();
    const run = runDeployment("dep_1");

    await vi.waitFor(() => {
      expect(state.calls).toContain("health:new-enerthya-storefront-dep_1-db");
    });
    // The dependent's container does not exist while the health check is
    // still pending.
    expect(createOrder()).not.toContain("enerthya-storefront-dep_1-api");
    expect(state.services.some((row) => row.service === "db" && row.status === "healthy")).toBe(
      false,
    );

    state.gate.resolve();
    await run;

    expect(createOrder()).toEqual([
      "enerthya-storefront-dep_1-db",
      "enerthya-storefront-dep_1-api",
    ]);
    expect(serviceRow("db").status).toBe("healthy");
    expect(serviceRow("api").status).toBe("healthy");
    expect(publishRoutes).toHaveBeenCalledTimes(1);
  });

  describe("volumes named by an earlier release", () => {
    const legacy = "enerthya-storefront-site-data";
    const withVolume = `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
    volumes:
      - site-data:/usr/share/nginx/html
`;

    it("keeps the data of the application that created the volume", async () => {
      state.compose = withVolume;
      state.volumes = { [legacy]: "app_1" };
      state.mounted = [legacy];

      await runDeployment("dep_1");

      expect(state.createSpecs[0]?.volumes).toEqual([
        { source: legacy, target: "/usr/share/nginx/html" },
      ]);
    });

    it("gives an application its own volume when the old name is someone else's", async () => {
      state.compose = withVolume;
      state.volumes = { [legacy]: "app_other" };

      await runDeployment("dep_1");

      expect(state.createSpecs[0]?.volumes).toEqual([
        { source: "enerthya-app-app_1-site-data", target: "/usr/share/nginx/html" },
      ]);
    });

    it("refuses to move a stack off a shared volume it is still using", async () => {
      state.compose = withVolume;
      state.volumes = { [legacy]: "app_other" };
      state.mounted = [legacy];

      await runDeployment("dep_1");

      expect(createOrder()).toEqual([]);
      expect(state.calls.some((call) => call.startsWith("volume:"))).toBe(false);
      expect(publishRoutes).not.toHaveBeenCalled();
      expect(failureMessage()).toContain("another application created");
      expect(failureMessage()).toContain("enerthya-app-app_1-site-data");
    });

    it("uses the copied volume once the operator has made it", async () => {
      state.compose = withVolume;
      state.volumes = { [legacy]: "app_other", "enerthya-app-app_1-site-data": "" };
      state.mounted = [legacy];

      await runDeployment("dep_1");

      expect(state.createSpecs[0]?.volumes).toEqual([
        { source: "enerthya-app-app_1-site-data", target: "/usr/share/nginx/html" },
      ]);
      expect(failureMessage()).toBeUndefined();
    });
  });

  describe("limits", () => {
    const one = `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
  worker:
    image: busybox:1.36
    depends_on: [web]
`;

    it("gives every service what the application was set to", async () => {
      state.compose = one;
      Object.assign(target, { memoryMb: 2048, cpuMillis: 1500 });
      await runDeployment("dep_1");
      expect(state.createSpecs).toHaveLength(2);
      for (const spec of state.createSpecs) {
        expect(spec).toMatchObject({ memoryMb: 2048, nanoCpus: 1_500_000_000 });
      }
    });

    it("refuses more than the server has before touching anything", async () => {
      state.compose = one;
      Object.assign(target, { cpuMillis: 6000 });
      await runDeployment("dep_1");
      expect(failureMessage()).toMatch(/asks for 6 CPUs and the server has 4/);
      expect(state.calls.filter((call) => !call.startsWith("transition:"))).toEqual([]);
    });

    it("says that the memory was the problem when it was", async () => {
      state.compose = one;
      state.failService = "-worker";
      state.outOfMemory = true;
      await runDeployment("dep_1");
      expect(failureMessage()).toMatch(
        /the runtime refused .* ran out of memory: its limit is 512 MB/,
      );
    });
  });

  it("keeps what a failed container wrote before removing it", async () => {
    state.compose = `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
  worker:
    image: busybox:1.36
    depends_on: [web]
`;
    state.failService = "-worker";
    state.output = ["Error: connect ECONNREFUSED 127.0.0.1:5432"];
    await runDeployment("dep_1");
    const at = state.log.indexOf("Last output of web:");
    expect(at).toBeGreaterThan(-1);
    expect(state.log[at + 1]).toBe("  | Error: connect ECONNREFUSED 127.0.0.1:5432");
    expect(at).toBeLessThan(state.log.findIndex((line) => line.startsWith("Removing service")));
  });

  describe("a stack that keeps data", () => {
    const withData = `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
    volumes:
      - site-data:/usr/share/nginx/html
`;

    it("stops the previous version before the new one starts", async () => {
      state.compose = withData;
      await runDeployment("dep_1");
      const paused = state.calls.indexOf("pause-previous");
      expect(paused).toBeGreaterThan(state.calls.indexOf("pull:nginx:1.29-alpine"));
      expect(paused).toBeLessThan(state.calls.findIndex((call) => call.startsWith("create:")));
    });

    it("serves the previous version again when the new one fails", async () => {
      state.compose = withData;
      state.failService = "-web";
      state.paused = true;
      await runDeployment("dep_1");
      expect(state.calls).toContain("resume-previous");
      expect(publishRoutes).toHaveBeenCalledTimes(1);
      expect(failureMessage()).toContain("the runtime refused");
    });

    it("does not interrupt a stack without volumes", async () => {
      state.compose = withData.split("    volumes:")[0] ?? "";
      await runDeployment("dep_1");
      expect(state.calls).not.toContain("pause-previous");
      expect(state.transitions.map((transition) => transition.to)).toContain("running");
    });

    it("does not stop anything when its volumes are refused", async () => {
      state.compose = withData;
      state.volumes = { "enerthya-storefront-site-data": "app_other" };
      state.mounted = ["enerthya-storefront-site-data"];
      await runDeployment("dep_1");
      expect(state.calls).not.toContain("pause-previous");
    });
  });

  it("stops the started services in reverse order and removes the network when one fails", async () => {
    state.compose = `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
    volumes:
      - site-data:/usr/share/nginx/html
  worker:
    image: busybox:1.36
    depends_on: [web]
`;
    state.failService = "-worker";

    await runDeployment("dep_1");

    expect(createOrder()).toEqual(["enerthya-storefront-dep_1-web"]);
    expect(state.calls).toContain("stop:new-enerthya-storefront-dep_1-web");
    expect(state.calls).toContain(`network-removed:${network}`);
    // Named volumes are data: a failed stack must not remove them.
    expect(state.calls.some((call) => call.startsWith("volume-removed:"))).toBe(false);

    expect(serviceRow("worker").status).toBe("failed");
    expect(serviceRow("worker").error).toContain("the runtime refused");
    expect(serviceRow("web").status).toBe("stopped");

    expect(failureMessage()).toContain("the runtime refused");
    expect(publishRoutes).not.toHaveBeenCalled();
  });

  it("stops the previous deployment's containers in reverse start order after the swap", async () => {
    state.compose = `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
    depends_on: [api]
  api:
    image: node:24-alpine
    depends_on: [cache]
  cache:
    image: redis:7-alpine
`;
    state.previous = [
      { id: "old-web", state: "running", labels: { "enerthya.service": "web" } },
      { id: "old-api", state: "running", labels: { "enerthya.service": "api" } },
      { id: "old-cache", state: "running", labels: { "enerthya.service": "cache" } },
    ];

    await runDeployment("dep_1");

    const stopped = state.calls
      .filter((call) => call.startsWith("stop:"))
      .map((call) => call.slice(5));
    expect(stopped).toEqual(["old-web", "old-api", "old-cache"]);
    expect(state.calls.indexOf("transition:running")).toBeLessThan(
      state.calls.indexOf("stop:old-web"),
    );
  });

  it("starts a single-service stack on its network and records starting then healthy", async () => {
    state.compose = `
services:
  web:
    image: nginx:1.29-alpine
    ports:
      - "8080:80"
    environment:
      GREETING: hello
    command: nginx -g "daemon off;"
    volumes:
      - site-data:/usr/share/nginx/html
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1/"]
      interval: 5s
      retries: 3
`;

    await runDeployment("dep_1");

    expect(state.inserted).toEqual([{ service: "web" }]);
    expect(state.services.map((row) => row.status)).toEqual(["starting", "healthy"]);
    expect(state.services.at(-1)?.healthcheckUrl).toBe("http://127.0.0.1:8080/");

    expect(state.calls).toContain("pull:nginx:1.29-alpine");
    expect(state.calls).toContain(`network:${network}`);
    expect(state.calls).toContain("volume:enerthya-app-app_1-site-data");
    expect(state.calls.indexOf("health:new-enerthya-storefront-dep_1-web")).toBeLessThan(
      state.calls.indexOf("http-healthy"),
    );

    const spec = state.createSpecs[0] as {
      name: string;
      containerPort: number;
      network: string;
      joinNetworks: string[];
      networkAliases: string[];
      command: string[];
      env: string[];
      volumes: Array<{ source: string; target: string }>;
      labels: Record<string, string>;
      healthcheck: { test: string[] };
    };
    expect(spec.name).toBe("enerthya-storefront-dep_1-web");
    expect(spec.containerPort).toBe(80);
    expect(spec.network).toBe(network);
    expect(spec.networkAliases).toEqual(["web"]);
    expect(spec.joinNetworks).toEqual(["enerthya-env-env_1"]);
    expect(spec.command).toEqual(["/bin/sh", "-c", 'nginx -g "daemon off;"']);
    expect(spec.env).toContain("GREETING=hello");
    expect(spec.volumes).toEqual([
      { source: "enerthya-app-app_1-site-data", target: "/usr/share/nginx/html" },
    ]);
    expect(spec.labels["enerthya.service"]).toBe("web");
    expect(spec.labels["enerthya.application"]).toBe("app_1");
    expect(spec.healthcheck.test).toEqual(["CMD", "wget", "-qO-", "http://127.0.0.1/"]);

    expect(state.transitions.map((transition) => transition.to)).toContain("running");
    expect(publishRoutes).toHaveBeenCalledTimes(1);
  });
});
