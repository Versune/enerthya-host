import { beforeEach, describe, expect, it, vi } from "vitest";

const connectRuntime = vi.fn();
const selectReadyRemoteServers = vi.fn();
const connectHost = vi.fn();
const warn = vi.fn();

vi.mock("@enerthya/core/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/runtime")>()),
  connectRuntime: () => connectRuntime(),
}));

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectReadyRemoteServers: (...args: unknown[]) => selectReadyRemoteServers(...args),
}));

vi.mock("../src/server-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/server-runtime")>()),
  connectHost: (...args: unknown[]) => connectHost(...args),
}));

vi.mock("../src/log", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: (...args: unknown[]) => warn(...args) },
}));

const { sweepVerificationContainers } = await import("../src/backup");

function fakeHost(containerIds: string[], volumeNames: string[] = []) {
  const removed: Array<{ id: string; options: unknown }> = [];
  const removedVolumes: string[] = [];
  const listContainers = vi.fn().mockResolvedValue(containerIds.map((id) => ({ Id: id })));
  const getContainer = vi.fn((id: string) => ({
    remove: vi.fn(async (options?: unknown) => {
      removed.push({ id, options });
    }),
  }));
  const listVolumes = vi.fn().mockResolvedValue({
    Volumes: volumeNames.map((Name) => ({ Name })),
  });
  const getVolume = vi.fn((name: string) => ({
    remove: vi.fn(async () => {
      removedVolumes.push(name);
    }),
  }));

  return {
    connection: {
      kind: "docker" as const,
      address: "fake",
      client: { listContainers, getContainer, listVolumes, getVolume },
    },
    listContainers,
    listVolumes,
    removed,
    removedVolumes,
  };
}

describe("sweepVerificationContainers", () => {
  beforeEach(() => {
    connectRuntime.mockReset();
    selectReadyRemoteServers.mockReset().mockResolvedValue([]);
    connectHost.mockReset();
    warn.mockReset();
  });

  it("removes containers labelled enerthya.verification on this machine and returns the count", async () => {
    const local = fakeHost(["verify-1", "verify-2"]);
    connectRuntime.mockResolvedValue(local.connection);

    await expect(sweepVerificationContainers()).resolves.toBe(2);

    expect(local.listContainers).toHaveBeenCalledExactlyOnceWith({
      all: true,
      filters: { label: ["enerthya.verification"] },
    });
    expect(local.removed).toEqual([
      { id: "verify-1", options: { force: true } },
      { id: "verify-2", options: { force: true } },
    ]);
  });

  it("sweeps leftover verification containers on each ready remote server too", async () => {
    const local = fakeHost(["verify-local"]);
    const remoteOne = fakeHost(["verify-r1-a", "verify-r1-b"]);
    const remoteTwo = fakeHost(["verify-r2-a"]);

    connectRuntime.mockResolvedValue(local.connection);
    selectReadyRemoteServers.mockResolvedValue([{ id: "srv-1" }, { id: "srv-2" }]);
    connectHost
      .mockResolvedValueOnce(remoteOne.connection)
      .mockResolvedValueOnce(remoteTwo.connection);

    await expect(sweepVerificationContainers()).resolves.toBe(4);

    expect(local.removed).toEqual([{ id: "verify-local", options: { force: true } }]);
    expect(remoteOne.removed).toEqual([
      { id: "verify-r1-a", options: { force: true } },
      { id: "verify-r1-b", options: { force: true } },
    ]);
    expect(remoteTwo.removed).toEqual([{ id: "verify-r2-a", options: { force: true } }]);
  });

  it("skips an unreachable remote server with a warning and sweeps the others", async () => {
    const local = fakeHost([]);
    const remoteUp = fakeHost(["verify-up"]);

    connectRuntime.mockResolvedValue(local.connection);
    selectReadyRemoteServers.mockResolvedValue([{ id: "srv-down" }, { id: "srv-up" }]);
    connectHost
      .mockRejectedValueOnce(new Error("SSH connection refused"))
      .mockResolvedValueOnce(remoteUp.connection);

    await expect(sweepVerificationContainers()).resolves.toBe(1);

    expect(remoteUp.removed).toEqual([{ id: "verify-up", options: { force: true } }]);
    expect(warn).toHaveBeenCalledWith(
      { serverId: "srv-down", err: "SSH connection refused" },
      "could not check a server for leftover verification containers",
    );
  });
});
