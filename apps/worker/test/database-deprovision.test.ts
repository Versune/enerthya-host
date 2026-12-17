import { beforeEach, describe, expect, it, vi } from "vitest";

const events: string[] = [];
const deleteRow = vi.fn();
const connect = vi.fn();
const removeFile = vi.fn();
const removeObject = vi.fn();

vi.mock("../src/server-runtime", () => ({
  connectServerById: (serverId: string | null) => connect(serverId),
}));
vi.mock("@enerthya/core/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/runtime")>()),
  stopAndRemove: async () => {
    events.push("stop");
  },
  removeVolume: async () => {
    events.push("volume");
  },
}));
vi.mock("@enerthya/core/s3", () => ({
  s3ConfigFromEnv: () => ({ bucket: "bucket" }),
  deleteObject: (...args: unknown[]) => {
    events.push("s3");
    return removeObject(...args);
  },
}));
vi.mock("node:fs/promises", () => ({
  rm: (...args: unknown[]) => {
    events.push("rm");
    return removeFile(...args);
  },
}));
vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  selectStorageProviderForOrganization: async () => null,
  getDb: () => ({}),
  selectManagedDatabaseForWorker: async () => ({ id: "db_1", volumeName: "vol_1", serverId: null }),
  selectDatabaseBackupFiles: async () => [
    { id: "b1", destination: "local", storagePath: "/data/enerthya/backups/b1.dump" },
    { id: "b2", destination: "s3", storagePath: "s3://bucket/backups/b2.dump" },
    { id: "b3", destination: "local", storagePath: "/etc/passwd" },
  ],
  deleteManagedDatabase: (...args: unknown[]) => {
    events.push("delete-row");
    return deleteRow(...args);
  },
}));
vi.mock("../src/backup", () => ({ runBackup: vi.fn() }));

const { deprovisionDatabase } = await import("../src/database-worker");

describe("deprovisionDatabase", () => {
  beforeEach(() => {
    events.length = 0;
    deleteRow.mockReset().mockResolvedValue(true);
    removeFile.mockReset().mockResolvedValue(undefined);
    removeObject.mockReset().mockResolvedValue(undefined);
    connect.mockReset().mockResolvedValue({
      client: { listContainers: async () => [{ Id: "c1" }] },
    });
    process.env.ENERTHYA_BACKUP_DIR = "/data/enerthya/backups";
  });

  it("stops the container, removes the volume, deletes the recorded dumps and the row", async () => {
    await deprovisionDatabase("db_1", "org_1");
    expect(events).toEqual(["stop", "volume", "rm", "s3", "delete-row"]);
    expect(removeFile).toHaveBeenCalledExactlyOnceWith("/data/enerthya/backups/b1.dump", {
      force: true,
    });
    expect(removeObject).toHaveBeenCalledExactlyOnceWith({ bucket: "bucket" }, "backups/b2.dump");
  });

  it("keeps the row when no runtime answers", async () => {
    connect.mockRejectedValue(new Error("No container runtime answered."));
    await expect(deprovisionDatabase("db_1", "org_1")).rejects.toThrow("runtime");
    expect(deleteRow).not.toHaveBeenCalled();
  });

  it("looks for the database on the server it was created for", async () => {
    await deprovisionDatabase("db_1", "org_1");
    expect(connect).toHaveBeenCalledWith(null);
  });
});
