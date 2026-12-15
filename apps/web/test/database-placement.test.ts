import { beforeEach, describe, expect, it, vi } from "vitest";

const insertDb = vi.fn();
const enqueue = vi.fn();
const server = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  environmentInOrganization: async () => true,
  countDatabases: async () => 0,
  findServer: (_db: unknown, organizationId: string, id: string) => server(organizationId, id),
  insertManagedDatabase: (_db: unknown, values: unknown) => insertDb(values),
}));
vi.mock("@enerthya/core/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/queue")>()),
  enqueueDatabaseJob: (...args: unknown[]) => enqueue(...args),
}));

const { createManagedDatabase, DatabasePlacementError } = await import("@/lib/databases");

const input = { name: "app-db", environmentId: "env_1", version: "17" as const };
const remote = (overrides: Record<string, unknown> = {}) => ({
  id: "srv_1",
  name: "edge-1",
  isLocal: false,
  status: "ready",
  lastProbeAt: new Date(),
  ...overrides,
});

describe("where a managed database is created", () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
    insertDb.mockReset().mockResolvedValue(undefined);
    enqueue.mockReset().mockResolvedValue(undefined);
    server.mockReset().mockResolvedValue(remote());
  });

  it("records this machine when no server is chosen", async () => {
    await createManagedDatabase("org_1", input);
    expect(insertDb).toHaveBeenCalledWith(expect.objectContaining({ serverId: null }));
  });

  it("records a ready server of the organization", async () => {
    await createManagedDatabase("org_1", { ...input, serverId: "srv_1" });
    expect(server).toHaveBeenCalledWith("org_1", "srv_1");
    expect(insertDb).toHaveBeenCalledWith(expect.objectContaining({ serverId: "srv_1" }));
  });

  it("refuses a server of another organization", async () => {
    server.mockResolvedValue(null);
    await expect(
      createManagedDatabase("org_1", { ...input, serverId: "srv_other" }),
    ).rejects.toBeInstanceOf(DatabasePlacementError);
    expect(insertDb).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("refuses a server that has not passed a connection test", async () => {
    server.mockResolvedValue(remote({ status: "unreachable" }));
    await expect(createManagedDatabase("org_1", { ...input, serverId: "srv_1" })).rejects.toThrow(
      /has not passed a connection test/,
    );
    expect(insertDb).not.toHaveBeenCalled();
  });
});
