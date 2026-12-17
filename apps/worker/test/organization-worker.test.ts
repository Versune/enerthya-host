import { beforeEach, describe, expect, it, vi } from "vitest";

const exists = vi.fn();
const selectManifest = vi.fn();
const deleteManifest = vi.fn();
const connect = vi.fn();
const listApps = vi.fn();
const listContainers = vi.fn();
const stop = vi.fn();
const removeVolume = vi.fn();
const deleteObject = vi.fn();
const removeFile = vi.fn();
const publish = vi.fn();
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
  organizationExists: (...args: unknown[]) => exists(...args),
  selectOrganizationTeardown: (...args: unknown[]) => selectManifest(...args),
  deleteOrganizationTeardown: (...args: unknown[]) => {
    events.push("delete-manifest");
    return deleteManifest(...args);
  },
  listPendingOrganizationTeardowns: async () => [],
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

const { runOrganizationTeardown } = await import("../src/organization-worker");

describe("runOrganizationTeardown", () => {
  beforeEach(() => {
    events.length = 0;
    exists.mockReset().mockResolvedValue(false);
    selectManifest.mockReset();
    deleteManifest.mockReset().mockResolvedValue(undefined);
    connect.mockReset().mockResolvedValue({
      client: { listContainers },
    });
    listApps.mockReset().mockResolvedValue([{ id: "c1" }]);
    listContainers.mockReset().mockResolvedValue([{ Id: "c2" }]);
    stop.mockReset().mockResolvedValue(undefined);
    removeVolume.mockReset().mockResolvedValue(undefined);
    deleteObject.mockReset().mockResolvedValue(undefined);
    removeFile.mockReset().mockResolvedValue(undefined);
    publish.mockReset().mockResolvedValue(undefined);
    process.env.ENERTHYA_BACKUP_DIR = "/data/enerthya/backups";
  });

  it("destroys containers, volumes and dumps, then drops the manifest and publishes", async () => {
    selectManifest.mockResolvedValue({
      applicationIds: ["app_1"],
      databases: [{ id: "db_1", volumeName: "vol_1" }],
      backups: [
        { id: "b1", destination: "local", storagePath: "/data/enerthya/backups/b1.dump" },
        { id: "b2", destination: "s3", storagePath: "s3://bucket/backups/db_1/b2.dump" },
      ],
    });
    await runOrganizationTeardown("org_1");
    expect(events).toEqual(["stop", "stop", "volume", "rm", "s3", "delete-manifest", "publish"]);
  });

  it("reaches the other servers with what the manifest kept, after this machine", async () => {
    selectManifest.mockResolvedValue({
      applicationIds: ["app_1"],
      remoteApplications: [{ applicationId: "app_1", server: remote }],
      databases: [{ id: "db_1", volumeName: "vol_1" }],
      backups: [],
    });
    connect.mockImplementation(async (target) => {
      if (target) events.push("remote");
      return { client: { listContainers } };
    });
    await runOrganizationTeardown("org_1");
    expect(events).toEqual([
      ...["stop", "stop", "volume"],
      ...["remote", "stop", "delete-manifest", "publish"],
    ]);

    connect.mockImplementation(async (target) => {
      if (target) throw new Error("Could not reach 10.0.4.12 over SSH: timed out");
      return { client: { listContainers } };
    });
    deleteManifest.mockClear();
    await expect(runOrganizationTeardown("org_1")).rejects.toThrow(/Could not reach/);
    expect(deleteManifest).not.toHaveBeenCalled();
  });

  it("publishes when an earlier attempt already finished", async () => {
    selectManifest.mockResolvedValue(null);
    await runOrganizationTeardown("org_1");
    expect(events).toEqual(["publish"]);
  });

  it("refuses while the organization row still exists", async () => {
    exists.mockResolvedValue(true);
    await expect(runOrganizationTeardown("org_1")).rejects.toThrow("still exists");
    expect(selectManifest).not.toHaveBeenCalled();
  });

  it("keeps the manifest when no runtime answers", async () => {
    selectManifest.mockResolvedValue({ applicationIds: [], databases: [], backups: [] });
    connect.mockResolvedValue(null);
    await expect(runOrganizationTeardown("org_1")).rejects.toThrow("runtime");
    expect(deleteManifest).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
});
