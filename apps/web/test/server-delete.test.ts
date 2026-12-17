import { beforeEach, describe, expect, it, vi } from "vitest";

const findServer = vi.fn();
const countServerDatabases = vi.fn();
const removeServer = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  findServer: (...args: unknown[]) => findServer(...args),
  countServerDatabases: (...args: unknown[]) => countServerDatabases(...args),
  removeServer: (...args: unknown[]) => removeServer(...args),
}));

const { deleteServer, ServerRefusal } = await import("@/lib/servers");

const serverRow = (overrides: Record<string, unknown> = {}) => ({
  id: "srv_1",
  name: "edge-1",
  host: "10.0.0.5",
  port: 22,
  username: "deploy",
  isLocal: false,
  status: "ready" as const,
  dockerVersion: "27.0.0",
  runtime: "docker",
  socketPath: "/var/run/docker.sock",
  lastProbeAt: new Date(),
  lastProbeError: null,
  hostKeyFingerprint: "SHA256:host-key",
  lastSeenAt: new Date(),
  servesDomains: false,
  proxyInstalled: false,
  proxySeenAt: null,
  proxyError: null,
  ...overrides,
});

describe("deleteServer", () => {
  beforeEach(() => {
    findServer.mockReset().mockResolvedValue(serverRow());
    countServerDatabases.mockReset().mockResolvedValue(0);
    removeServer.mockReset().mockResolvedValue(true);
  });

  it("refuses the machine the panel runs on", async () => {
    findServer.mockResolvedValue(
      serverRow({ name: "This machine", host: "127.0.0.1", isLocal: true }),
    );

    const refusal = deleteServer("org_1", "srv_1");
    await expect(refusal).rejects.toBeInstanceOf(ServerRefusal);
    await expect(refusal).rejects.toThrow(/where the panel runs and cannot be removed/);

    expect(countServerDatabases).not.toHaveBeenCalled();
    expect(removeServer).not.toHaveBeenCalled();
  });

  it("refuses a server that still runs one managed database", async () => {
    countServerDatabases.mockResolvedValue(1);

    const refusal = deleteServer("org_1", "srv_1");
    await expect(refusal).rejects.toBeInstanceOf(ServerRefusal);
    await expect(refusal).rejects.toThrow(/still runs a managed database/);

    expect(removeServer).not.toHaveBeenCalled();
  });

  it("refuses a server that still runs multiple managed databases", async () => {
    countServerDatabases.mockResolvedValue(2);

    const refusal = deleteServer("org_1", "srv_1");
    await expect(refusal).rejects.toBeInstanceOf(ServerRefusal);
    await expect(refusal).rejects.toThrow(/2 managed databases/);

    expect(removeServer).not.toHaveBeenCalled();
  });

  it("removes the server when no managed databases run on it", async () => {
    countServerDatabases.mockResolvedValue(0);

    await expect(deleteServer("org_1", "srv_1")).resolves.toBe(true);

    expect(findServer).toHaveBeenCalledExactlyOnceWith({}, "org_1", "srv_1");
    expect(countServerDatabases).toHaveBeenCalledExactlyOnceWith({}, "srv_1");
    expect(removeServer).toHaveBeenCalledExactlyOnceWith({}, "org_1", "srv_1");
  });
});
