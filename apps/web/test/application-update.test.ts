import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  application: null as Record<string, unknown> | null,
  deployKey: null as string | null,
  outcome: "updated" as "updated" | "busy" | "missing",
  written: null as Record<string, unknown> | null,
}));
const context = vi.hoisted(() => vi.fn());

vi.mock("@/lib/current-org", () => ({ currentOrganization: () => context() }));
vi.mock("@enerthya/core/crypto", () => ({
  encryptSecret: (value: string) => `enc:${value}`,
  decryptSecret: (value: string) => value.replace(/^enc:/, ""),
}));
vi.mock("@enerthya/core/deploy-key", () => ({
  generateDeployKey: () => ({ privateKey: "new-key", publicKey: "ssh-ed25519 AAAA" }),
  publicKeyFromPrivate: (key: string) => (key === "unreadable" ? null : "ssh-ed25519 AAAA"),
}));
vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectApplication: async () => state.application,
  selectDeployHook: async () => ({ deployKeyEncrypted: state.deployKey }),
  updateApplicationSettings: async (
    _db: unknown,
    _org: string,
    _id: string,
    values: Record<string, unknown>,
  ) => {
    state.written = values;
    return state.outcome;
  },
}));

const { PATCH } = await import("@/app/api/applications/[id]/route");

const body = {
  name: "Shop",
  sourceType: "git",
  gitUrl: "https://github.com/example/shop",
  gitBranch: "release",
  buildType: "nixpacks",
  dockerImage: "",
  port: 8080,
  healthcheckPath: "/health",
  volumes: [],
  dataPaths: [],
  memoryMb: 512,
  cpus: 1,
};

function patch(value: unknown) {
  return PATCH(
    new Request("http://panel.test/api/applications/app_1", {
      method: "PATCH",
      body: JSON.stringify(value),
    }),
    { params: Promise.resolve({ id: "app_1" }) },
  );
}

async function errorOf(response: Response): Promise<string> {
  return ((await response.json()) as { error: string }).error;
}

describe("PATCH /api/applications/[id]", () => {
  beforeEach(() => {
    context.mockResolvedValue({ organization: { id: "org_1" }, role: "admin" });
    state.application = { id: "app_1", kind: "web", serverIsLocal: null };
    state.deployKey = "enc:old-key";
    state.outcome = "updated";
    state.written = null;
  });

  it("stores the new settings and keeps the registered deploy key", async () => {
    expect((await patch(body)).status).toBe(200);
    expect(state.written).toMatchObject({
      gitUrl: "https://github.com/example/shop",
      gitBranch: "release",
      buildType: "nixpacks",
      dockerImage: null,
      port: 8080,
      healthcheckPath: "/health",
    });
    expect(state.written).not.toHaveProperty("deployKeyEncrypted");
  });

  it("keeps the build of a Compose stack, and keeps it to Compose stacks", async () => {
    state.application = { id: "app_1", kind: "compose", serverIsLocal: null };
    expect((await patch(body)).status).toBe(200);
    expect(state.written).toMatchObject({ buildType: "docker-compose" });

    state.application = { id: "app_1", kind: "web", serverIsLocal: null };
    const refused = await patch({ ...body, buildType: "docker-compose" });
    expect(refused.status).toBe(400);
    expect(await errorOf(refused)).toMatch(/Only a Compose stack/);
  });

  it("creates a deploy key when an image application moves to a repository", async () => {
    state.deployKey = null;
    expect((await patch(body)).status).toBe(200);
    expect(state.written?.deployKeyEncrypted).toBe("enc:new-key");
  });

  it("replaces a stored deploy key that cannot be read", async () => {
    state.deployKey = "enc:unreadable";
    expect((await patch(body)).status).toBe(200);
    expect(state.written?.deployKeyEncrypted).toBe("enc:new-key");
  });

  it("stores registry credentials encrypted on an image application", async () => {
    state.application = {
      id: "app_1",
      kind: "web",
      sourceType: "image",
      serverIsLocal: null,
      registryHost: null,
      registryUsername: null,
      registryTokenSet: false,
    };
    const response = await patch({
      ...body,
      sourceType: "image",
      gitUrl: "",
      dockerImage: "ghcr.io/team/shop:1",
      registryHost: "ghcr.io",
      registryUsername: "bot",
      registryToken: "secret-token",
    });
    expect(response.status).toBe(200);
    expect(state.written).toMatchObject({
      dockerImage: "ghcr.io/team/shop:1",
      registryHost: "ghcr.io",
      registryUsername: "bot",
      registryTokenEncrypted: "enc:secret-token",
    });
  });

  it("keeps a stored registry token on a blank field and clears it with the username", async () => {
    state.application = {
      id: "app_1",
      kind: "web",
      sourceType: "image",
      serverIsLocal: null,
      registryHost: "ghcr.io",
      registryUsername: "bot",
      registryTokenSet: true,
    };
    const image = {
      ...body,
      sourceType: "image",
      gitUrl: "",
      dockerImage: "ghcr.io/team/shop:1",
      registryHost: "ghcr.io",
      registryUsername: "bot",
      registryToken: "",
    };
    expect((await patch(image)).status).toBe(200);
    expect(state.written).toMatchObject({ registryHost: "ghcr.io", registryUsername: "bot" });
    expect(state.written).not.toHaveProperty("registryTokenEncrypted");

    expect((await patch({ ...image, registryUsername: "" })).status).toBe(200);
    expect(state.written).toMatchObject({
      registryHost: null,
      registryUsername: null,
      registryTokenEncrypted: null,
    });

    expect((await patch({ ...image, registryUsername: "", registryToken: "orphan" })).status).toBe(
      400,
    );
    expect((await patch({ ...image, registryToken: "new-token" })).status).toBe(200);
    expect(state.written?.registryTokenEncrypted).toBe("enc:new-token");
  });

  it("refuses registry credentials that cannot be used together", async () => {
    state.application = {
      id: "app_1",
      kind: "web",
      sourceType: "image",
      serverIsLocal: null,
      registryHost: null,
      registryUsername: null,
      registryTokenSet: false,
    };
    const image = {
      ...body,
      sourceType: "image",
      gitUrl: "",
      dockerImage: "ghcr.io/team/shop:1",
    };
    const missingToken = await patch({ ...image, registryUsername: "bot" });
    expect(missingToken.status).toBe(400);
    expect(await errorOf(missingToken)).toMatch(/registry token/);
    const missingUser = await patch({ ...image, registryToken: "secret" });
    expect(missingUser.status).toBe(400);
    expect(await errorOf(missingUser)).toMatch(/username/);
  });

  it("refuses a read-only member and an anonymous caller", async () => {
    context.mockResolvedValue({ organization: { id: "org_1" }, role: "member" });
    expect((await patch(body)).status).toBe(403);
    context.mockResolvedValue(null);
    expect((await patch(body)).status).toBe(401);
    expect(state.written).toBeNull();
  });

  it("answers 404 for an application outside the organization", async () => {
    state.application = null;
    expect((await patch(body)).status).toBe(404);
    expect(state.written).toBeNull();
  });

  it("answers 409 while a deployment is in flight", async () => {
    state.outcome = "busy";
    const response = await patch(body);
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toMatch(/queued or running/);
  });

  it("refuses a partial body instead of resetting the fields it leaves out", async () => {
    const { healthcheckPath: _path, ...partial } = body;
    expect((await patch(partial)).status).toBe(400);
    expect((await patch({ ...body, sourceType: "image" })).status).toBe(400);
    expect(state.written).toBeNull();
  });

  it("keeps a Compose stack on its repository", async () => {
    state.application = { id: "app_1", kind: "compose", serverIsLocal: null };
    const response = await patch({ ...body, sourceType: "image", dockerImage: "nginx:1.27" });
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toMatch(/Compose stack/);
  });

  it("stores the limits, half a CPU included, and refuses to go without", async () => {
    expect((await patch({ ...body, memoryMb: "2048", cpus: "0.5" })).status).toBe(200);
    expect(state.written).toMatchObject({ memoryMb: 2048, cpuMillis: 500 });
    for (const limits of [
      { memoryMb: "" },
      { memoryMb: 32 },
      { memoryMb: 512.5 },
      { cpus: 0 },
      { cpus: "two" },
      { cpus: undefined },
    ]) {
      expect((await patch({ ...body, ...limits })).status, JSON.stringify(limits)).toBe(400);
    }
  });

  it("stores data folders, and refuses them on a Compose stack", async () => {
    expect((await patch({ ...body, dataPaths: ["/app/data"] })).status).toBe(200);
    expect(state.written?.dataPaths).toEqual(["/app/data"]);
    expect(await errorOf(await patch({ ...body, dataPaths: ["/app/../etc"] }))).toMatch(/\.\./);
    expect(await errorOf(await patch({ ...body, dataPaths: ["/data", "/data"] }))).toMatch(/twice/);

    state.application = { id: "app_1", kind: "compose", serverIsLocal: null };
    expect(await errorOf(await patch({ ...body, dataPaths: ["/data"] }))).toMatch(
      /docker-compose\.yml/,
    );
  });

  it("only lets a background service mount its own host paths", async () => {
    const volumes = [{ source: "/data/enerthya/apps/app_1/config.yml", target: "/app/config.yml" }];
    expect(await errorOf(await patch({ ...body, volumes }))).toMatch(/Only a background service/);

    state.application = { id: "app_1", kind: "service", serverIsLocal: null };
    expect((await patch({ ...body, volumes })).status).toBe(200);
    expect(state.written?.volumes).toEqual(volumes);

    const foreign = [{ source: "/data/enerthya/apps/app_2/secret", target: "/app/secret" }];
    expect(await errorOf(await patch({ ...body, volumes: foreign }))).toMatch(/cannot be mounted/);

    state.application = { id: "app_1", kind: "service", serverIsLocal: false };
    expect(await errorOf(await patch({ ...body, volumes }))).toMatch(/remote application/);
  });
});
