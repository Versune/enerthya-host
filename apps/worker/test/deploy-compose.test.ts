import { beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@enerthya/core/proxy", () => ({
  publishRoutes: (...args: unknown[]) => publishRoutes(...args),
}));

vi.mock("@enerthya/core/runtime", () => ({
  connectRuntime: async () => ({
    kind: "docker",
    address: "/var/run/docker.sock",
    client: { getContainer: () => ({ inspect: async () => null }) },
  }),
  containerName: (slug: string, id: string) => `enerthya-${slug}-${id.slice(0, 8)}`,
  createAndStart: async (_client: unknown, spec: Record<string, unknown>) => {
    state.createSpecs.push(spec);
    state.calls.push("create");
    return { id: "new-container", hostPort: 8080 };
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
  ensureVolume: async (_client: unknown, name: string) => {
    state.calls.push(`volume:${name}`);
  },
  removeNetwork: async () => undefined,
  listApplicationContainers: async () => [],
  missingRuntimeMessage: () => "no runtime",
  stopAndRemove: async (_client: unknown, id: string) => {
    state.calls.push(`stop:${id}`);
  },
  waitForHealthy: async () => {
    state.calls.push("healthy");
  },
  waitForContainerHealthy: async () => {
    state.calls.push("container-healthy");
  },
}));

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectDeploymentTarget: async () => target,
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
  appendDeploymentLog: async () => undefined,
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

vi.mock("../src/notify", () => ({ notifyFailure: async () => undefined }));
vi.mock("../src/naming", () => ({ imageTagFor: (slug: string, id: string) => `${slug}:${id}` }));

const { runDeployment } = await import("../src/deploy");

function failureMessage(): string | undefined {
  return state.transitions.find((transition) => transition.to === "failed")?.error;
}

describe("runDeployment — a single-service compose stack", () => {
  beforeEach(() => {
    state.calls.length = 0;
    state.transitions.length = 0;
    state.inserted.length = 0;
    state.services.length = 0;
    state.createSpecs.length = 0;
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
`;

    await runDeployment("dep_1");

    const message = failureMessage();
    expect(message).toContain("services.web.deploy");
    expect(message).toContain("swarm deployment settings are not supported");
    expect(state.calls).not.toContain("create");
    expect(state.calls.some((call) => call.startsWith("network:"))).toBe(false);
    expect(state.inserted).toEqual([]);
    expect(state.services).toEqual([]);
  });

  it("refuses a multi-service stack with the next-milestone message", async () => {
    state.compose = `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
  cache:
    image: redis:7-alpine
`;

    await runDeployment("dep_1");

    const message = failureMessage();
    expect(message).toMatch(/multi-service stacks arrive in the next milestone/);
    expect(state.calls).not.toContain("create");
    expect(state.inserted).toEqual([]);
  });

  it("starts the entry on its network, waits for both health checks and records the rows", async () => {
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
    expect(state.services.map((row) => row.status)).toEqual(["building", "starting", "healthy"]);
    expect(state.services.at(-1)?.healthcheckUrl).toBe("http://127.0.0.1:8080/");

    expect(state.calls).toContain("pull:nginx:1.29-alpine");
    expect(state.calls).toContain("network:enerthya-app-storefront-dep_1");
    expect(state.calls).toContain("volume:enerthya-storefront-site-data");
    expect(state.calls.indexOf("container-healthy")).toBeLessThan(state.calls.indexOf("healthy"));

    const spec = state.createSpecs[0] as {
      name: string;
      containerPort: number;
      network: string;
      networkAliases: string[];
      command: string[];
      env: string[];
      volumes: Array<{ source: string; target: string }>;
      labels: Record<string, string>;
      healthcheck: { test: string[] };
    };
    expect(spec.name).toBe("enerthya-storefront-dep_1-web");
    expect(spec.containerPort).toBe(80);
    expect(spec.network).toBe("enerthya-app-storefront-dep_1");
    expect(spec.networkAliases).toEqual(["web"]);
    expect(spec.command).toEqual(["/bin/sh", "-c", 'nginx -g "daemon off;"']);
    expect(spec.env).toContain("GREETING=hello");
    expect(spec.volumes).toEqual([
      { source: "enerthya-storefront-site-data", target: "/usr/share/nginx/html" },
    ]);
    expect(spec.labels["enerthya.service"]).toBe("web");
    expect(spec.labels["enerthya.application"]).toBe("app_1");
    expect(spec.healthcheck.test).toEqual(["CMD", "wget", "-qO-", "http://127.0.0.1/"]);

    expect(state.transitions.map((transition) => transition.to)).toContain("running");
    expect(publishRoutes).toHaveBeenCalledTimes(1);
  });

  it("builds the entry when the service declares a build context", async () => {
    state.compose = `
services:
  web:
    build:
      context: .
      dockerfile: docker/Dockerfile
    ports: ["8080:80"]
`;

    await runDeployment("dep_1");

    expect(state.calls).toContain("build:storefront:dep_1");
    const spec = state.createSpecs[0] as { image: string; containerPort: number };
    expect(spec.image).toBe("storefront:dep_1");
    expect(spec.containerPort).toBe(80);
  });
});
