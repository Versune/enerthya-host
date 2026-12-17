import { beforeEach, describe, expect, it, vi } from "vitest";

const select = vi.fn();
const remove = vi.fn();
const connect = vi.fn();
const list = vi.fn();
const stop = vi.fn();
const publish = vi.fn();
const removeVolumes = vi.fn();
const servers = vi.fn();
const events: string[] = [];

const remote = {
  id: "srv_1",
  host: "10.0.4.12",
  port: 22,
  username: "root",
  runtime: "docker",
  socketPath: "/var/run/docker.sock",
  hostKeyFingerprint: "SHA256:pinned",
  privateKeyEncrypted: null,
};

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectApplicationServers: async (_db: unknown, id: string) => servers(id),
  selectApplication: (...args: unknown[]) => select(...args),
  selectPreviewChildIds: async () => [],
  selectStorageProviderForOrganization: async () => null,
  removeApplication: (...args: unknown[]) => remove(...args),
  withApplicationLock: async (_db: unknown, _id: string, run: () => Promise<unknown>) => ({
    locked: true,
    value: await run(),
  }),
}));

vi.mock("@enerthya/core/transport", () => ({
  connectServerRuntime: (target: unknown) => connect(target),
}));

vi.mock("@enerthya/core/runtime", () => ({
  missingRuntimeMessage: () => "No container runtime answered.",
  listApplicationContainers: (...args: unknown[]) => list(...args),
  removeApplicationVolumes: (_client: unknown, id: string) => {
    events.push("volumes");
    return removeVolumes(id);
  },
  stopAndRemove: (...args: unknown[]) => {
    events.push("stop");
    return stop(...args);
  },
}));

vi.mock("../src/proxy-server", () => ({
  publishAllRoutes: () => {
    events.push("publish");
    return publish();
  },
}));

const deleteBackupFiles = vi.fn(async (_db: unknown, _id: string, _org: string) => undefined);
vi.mock("../src/application-backup", () => ({
  deleteApplicationBackupFiles: (db: unknown, id: string, orgId: string) =>
    deleteBackupFiles(db, id, orgId),
  runApplicationBackup: vi.fn(),
  runApplicationRestore: vi.fn(),
}));

const { runApplicationRemoval } = await import("../src/application-worker");

describe("runApplicationRemoval", () => {
  beforeEach(() => {
    events.length = 0;
    servers.mockReset().mockResolvedValue([null]);
    select.mockReset();
    remove.mockReset();
    connect.mockReset();
    list.mockReset();
    stop.mockReset();
    publish.mockReset();
    connect.mockResolvedValue({ client: {} });
    list.mockResolvedValue([{ id: "c1" }, { id: "c2" }]);
    stop.mockResolvedValue(undefined);
    remove.mockImplementation(async () => {
      events.push("delete");
      return true;
    });
    publish.mockResolvedValue(undefined);
    removeVolumes.mockReset().mockResolvedValue([]);
  });

  it("stops every container before deleting the row, then republishes", async () => {
    select.mockResolvedValue({ id: "app_1" });
    await runApplicationRemoval("app_1", "org_1");
    expect(stop).toHaveBeenCalledTimes(2);
    expect(events).toEqual(["stop", "stop", "delete", "publish"]);
    expect(deleteBackupFiles).toHaveBeenCalledWith(expect.anything(), "app_1", "org_1");
  });

  it("destroys the data only when asked, after the containers and before the row", async () => {
    select.mockResolvedValue({ id: "app_1" });
    await runApplicationRemoval("app_1", "org_1");
    expect(removeVolumes).not.toHaveBeenCalled();

    events.length = 0;
    await runApplicationRemoval("app_1", "org_1", { deleteData: true });
    expect(events).toEqual(["stop", "stop", "volumes", "delete", "publish"]);
  });

  it("keeps the row when the data could not be destroyed, so a retry can finish", async () => {
    select.mockResolvedValue({ id: "app_1" });
    removeVolumes.mockRejectedValue(new Error("the runtime is gone"));
    await expect(runApplicationRemoval("app_1", "org_1", { deleteData: true })).rejects.toThrow(
      "the runtime is gone",
    );
    expect(remove).not.toHaveBeenCalled();
  });

  it("still publishes when an earlier attempt already deleted the row", async () => {
    select.mockResolvedValue(null);
    await runApplicationRemoval("app_1", "org_1");
    expect(connect).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(events).toEqual(["publish"]);
  });

  it("stops the containers on the other server too, and destroys the data there", async () => {
    select.mockResolvedValue({ id: "app_1" });
    servers.mockResolvedValue([null, remote]);
    connect.mockImplementation(async (target) => ({ client: target ? "remote" : "local" }));
    list.mockImplementation(async (client) => (client === "remote" ? [{ id: "far" }] : []));
    await runApplicationRemoval("app_1", "org_1", { deleteData: true });
    expect(connect).toHaveBeenLastCalledWith(
      expect.objectContaining({ host: "10.0.4.12", expectedHostKey: "SHA256:pinned" }),
    );
    expect(stop).toHaveBeenCalledExactlyOnceWith("remote", "far");
    expect(events).toEqual(["volumes", "stop", "volumes", "delete", "publish"]);
  });

  it("keeps the row while the other server does not answer", async () => {
    select.mockResolvedValue({ id: "app_1" });
    servers.mockResolvedValue([null, remote]);
    connect.mockImplementation(async (target) => {
      if (target) throw new Error("Could not reach 10.0.4.12 over SSH: timed out");
      return { client: {} };
    });
    await expect(runApplicationRemoval("app_1", "org_1")).rejects.toThrow(/Could not reach/);
    expect(remove).not.toHaveBeenCalled();
  });

  it("keeps the row when no runtime answers, so a retry can find the containers", async () => {
    select.mockResolvedValue({ id: "app_1" });
    connect.mockResolvedValue(null);
    await expect(runApplicationRemoval("app_1", "org_1")).rejects.toThrow("runtime");
    expect(remove).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
});
