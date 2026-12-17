import { beforeEach, describe, expect, it, vi } from "vitest";

const selectTeardown = vi.fn();
const removeProject = vi.fn();
const connect = vi.fn();
const listApps = vi.fn();
const stop = vi.fn();
const removeVolume = vi.fn();
const deleteObject = vi.fn();
const removeFile = vi.fn();
const publish = vi.fn();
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
  selectStorageProviderForOrganization: async () => null,
  getDb: () => ({}),
  selectApplicationServers: async (_db: unknown, id: string) => servers(id),
  selectProjectTeardown: (...args: unknown[]) => selectTeardown(...args),
  removeProject: (...args: unknown[]) => {
    events.push("delete");
    return removeProject(...args);
  },
  withAdvisoryLock: async (_db: unknown, _key: string, run: () => Promise<unknown>) => ({
    locked: true,
    value: await run(),
  }),
}));

vi.mock("@enerthya/core/transport", () => ({
  connectServerRuntime: (target: unknown) => connect(target),
}));

vi.mock("@enerthya/core/runtime", () => ({
  missingRuntimeMessage: () => "No container runtime answered.",
  connectRuntime: () => connect(null),
  listApplicationContainers: (...args: unknown[]) => listApps(...args),
  stopAndRemove: (...args: unknown[]) => {
    events.push("stop");
    return stop(...args);
  },
  removeVolume: (...args: unknown[]) => {
    events.push("volume");
    return removeVolume(...args);
  },
}));

vi.mock("@enerthya/core/s3", () => ({
  s3ConfigFromEnv: () => ({ bucket: "bucket" }),
  deleteObject: (...args: unknown[]) => {
    events.push("s3");
    return deleteObject(...args);
  },
}));

vi.mock("node:fs/promises", () => ({
  rm: (...args: unknown[]) => {
    events.push("rm");
    return removeFile(...args);
  },
}));

vi.mock("../src/proxy-server", () => ({
  publishAllRoutes: () => {
    events.push("publish");
    return publish();
  },
}));

const { runProjectTeardown } = await import("../src/project-worker");

describe("runProjectTeardown", () => {
  beforeEach(() => {
    events.length = 0;
    servers.mockReset().mockResolvedValue([null]);
    selectTeardown.mockReset();
    removeProject.mockReset();
    connect.mockReset();
    listApps.mockReset();
    stop.mockReset();
    removeVolume.mockReset();
    deleteObject.mockReset();
    removeFile.mockReset();
    publish.mockReset();
    process.env.ENERTHYA_BACKUP_DIR = "/data/enerthya/backups";
    connect.mockResolvedValue({
      client: { listContainers: vi.fn().mockResolvedValue([]) },
    });
    listApps.mockResolvedValue([{ id: "c1" }]);
    removeProject.mockResolvedValue(true);
    publish.mockResolvedValue(undefined);
  });

  it("destroys containers, volumes and dumps before deleting the row and publishing", async () => {
    selectTeardown.mockResolvedValue({
      applicationIds: ["app_1"],
      databases: [{ id: "db_1", volumeName: "vol_1" }],
      backups: [
        { id: "b1", destination: "local", storagePath: "/data/enerthya/backups/b1.dump" },
        { id: "b2", destination: "s3", storagePath: "s3://bucket/backups/db_1/b2.dump" },
      ],
    });
    await runProjectTeardown("project_1", "org_1");
    expect(events).toEqual(["stop", "volume", "rm", "s3", "delete", "publish"]);
    expect(removeVolume).toHaveBeenCalledWith(expect.anything(), "vol_1");
    expect(deleteObject).toHaveBeenCalledWith({ bucket: "bucket" }, "backups/db_1/b2.dump");
  });

  it("reaches the other servers its applications ran on", async () => {
    selectTeardown.mockResolvedValue({ applicationIds: ["app_1"], databases: [], backups: [] });
    servers.mockResolvedValue([null, remote]);
    await runProjectTeardown("project_1", "org_1");
    expect(connect).toHaveBeenLastCalledWith(expect.objectContaining({ host: "10.0.4.12" }));
    expect(events).toEqual(["stop", "stop", "delete", "publish"]);
  });

  it("publishes even when an earlier attempt already removed the rows", async () => {
    selectTeardown.mockResolvedValue(null);
    await runProjectTeardown("project_1", "org_1");
    expect(connect).not.toHaveBeenCalled();
    expect(events).toEqual(["publish"]);
  });

  it("keeps the rows when no runtime answers", async () => {
    selectTeardown.mockResolvedValue({ applicationIds: [], databases: [], backups: [] });
    connect.mockResolvedValue(null);
    await expect(runProjectTeardown("project_1", "org_1")).rejects.toThrow("runtime");
    expect(removeProject).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("does not delete a local dump outside the backups directory", async () => {
    selectTeardown.mockResolvedValue({
      applicationIds: [],
      databases: [],
      backups: [{ id: "b3", destination: "local", storagePath: "/tmp/not-ours.dump" }],
    });
    await runProjectTeardown("project_1", "org_1");
    expect(removeFile).not.toHaveBeenCalled();
    expect(events).toEqual(["delete", "publish"]);
  });
});
