import { beforeEach, describe, expect, it, vi } from "vitest";

const selectDeployServer = vi.fn();
const connectServerRuntime = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectDeployServer: (...args: unknown[]) => selectDeployServer(...args),
}));

vi.mock("@enerthya/core/transport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/transport")>()),
  connectServerRuntime: (...args: unknown[]) => connectServerRuntime(...args),
}));

vi.mock("@enerthya/core/crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/crypto")>()),
  decryptSecret: (value: string) => `plain:${value}`,
}));

const { connectServerById } = await import("../src/server-runtime");

const localConnection = { kind: "docker" as const, address: "/var/run/docker.sock", client: {} };
const remoteConnection = { kind: "docker" as const, address: "ssh://10.0.0.5", client: {} };

const serverRow = (overrides: Record<string, unknown> = {}) => ({
  id: "srv-1",
  name: "edge-1",
  host: "10.0.0.5",
  port: 2222,
  username: "deploy",
  isLocal: false,
  status: "ready" as const,
  runtime: "docker",
  socketPath: "/var/run/docker.sock",
  lastProbeAt: new Date("2026-12-15T10:00:00Z"),
  dockerVersion: "27.0.0",
  hostKeyFingerprint: "SHA256:host-key",
  servesDomains: false,
  privateKeyEncrypted: "cipher-key",
  ...overrides,
});

describe("connectServerById", () => {
  beforeEach(() => {
    selectDeployServer.mockReset();
    connectServerRuntime.mockReset();
  });

  it("connects to this machine when serverId is null", async () => {
    connectServerRuntime.mockResolvedValue(localConnection);

    await expect(connectServerById(null)).resolves.toBe(localConnection);

    expect(selectDeployServer).not.toHaveBeenCalled();
    expect(connectServerRuntime).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("connects to this machine when the row is the local server", async () => {
    selectDeployServer.mockResolvedValue(serverRow({ id: "srv-local", isLocal: true }));
    connectServerRuntime.mockResolvedValue(localConnection);

    await expect(connectServerById("srv-local")).resolves.toBe(localConnection);

    expect(selectDeployServer).toHaveBeenCalledExactlyOnceWith({}, "srv-local");
    expect(connectServerRuntime).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("connects to a remote server using its decrypted transport target", async () => {
    selectDeployServer.mockResolvedValue(serverRow({ id: "srv-remote", isLocal: false }));
    connectServerRuntime.mockResolvedValue(remoteConnection);

    await expect(connectServerById("srv-remote")).resolves.toBe(remoteConnection);

    expect(selectDeployServer).toHaveBeenCalledExactlyOnceWith({}, "srv-remote");
    expect(connectServerRuntime).toHaveBeenCalledExactlyOnceWith({
      id: "srv-remote",
      host: "10.0.0.5",
      port: 2222,
      username: "deploy",
      privateKey: "plain:cipher-key",
      expectedHostKey: "SHA256:host-key",
      socketPath: "/var/run/docker.sock",
      runtime: "docker",
    });
  });

  it("refuses a missing server id instead of falling back to this machine", async () => {
    selectDeployServer.mockResolvedValue(null);

    await expect(connectServerById("srv-gone")).rejects.toThrow(
      "The server this database runs on no longer exists.",
    );

    expect(selectDeployServer).toHaveBeenCalledExactlyOnceWith({}, "srv-gone");
    expect(connectServerRuntime).not.toHaveBeenCalled();
  });
});
