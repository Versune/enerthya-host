import { beforeEach, describe, expect, it, vi } from "vitest";

const selectApplication = vi.fn();
const selectJob = vi.fn();
const insertBackup = vi.fn();
const updateBackup = vi.fn();
const setSchedule = vi.fn();
const enqueueBackup = vi.fn();
const enqueueRestore = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectApplication: (...args: unknown[]) => selectApplication(...args),
  selectApplicationBackupJob: (...args: unknown[]) => selectJob(...args),
  insertApplicationBackup: (...args: unknown[]) => insertBackup(...args),
  updateApplicationBackup: (...args: unknown[]) => updateBackup(...args),
  setApplicationBackupSchedule: (...args: unknown[]) => setSchedule(...args),
}));

vi.mock("@enerthya/core/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/queue")>()),
  enqueueApplicationBackupJob: (...args: unknown[]) => enqueueBackup(...args),
  enqueueApplicationRestoreJob: (...args: unknown[]) => enqueueRestore(...args),
}));

const { createApplicationBackup, requestApplicationRestore, setApplicationSchedule } = await import(
  "@/lib/application-backups"
);
const { QueueUnavailableError } = await import("@/lib/databases");

const app = {
  id: "app_1",
  dataPaths: ["/data"],
};

const backup = {
  id: "b1",
  applicationId: "app_1",
  organizationId: "org_1",
  status: "succeeded",
  destination: "local",
  storagePath: "/backups/b1.tar",
  folders: [
    { path: "/data", volume: "enerthya-app-app_1-data", files: 1, bytes: 5, manifestHash: "h" },
  ],
  restoreState: null,
  restoreNote: null,
};

describe("application backups", () => {
  beforeEach(() => {
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
    selectApplication.mockReset().mockResolvedValue(app);
    selectJob.mockReset().mockResolvedValue(backup);
    insertBackup.mockReset().mockResolvedValue(undefined);
    updateBackup.mockReset().mockResolvedValue(undefined);
    setSchedule.mockReset().mockResolvedValue(undefined);
    enqueueBackup.mockReset().mockResolvedValue(undefined);
    enqueueRestore.mockReset().mockResolvedValue(undefined);
  });

  it("queues a backup of the application's data folders", async () => {
    const id = await createApplicationBackup("org_1", "app_1");
    expect(insertBackup).toHaveBeenCalledWith({}, "app_1", id);
    expect(enqueueBackup).toHaveBeenCalledWith("redis://127.0.0.1:6379", id);
  });

  it("refuses an application without data folders before writing a row", async () => {
    selectApplication.mockResolvedValue({ ...app, dataPaths: null });
    await expect(createApplicationBackup("org_1", "app_1")).rejects.toThrow(
      "This application has no data folders to back up",
    );
    expect(insertBackup).not.toHaveBeenCalled();
    expect(enqueueBackup).not.toHaveBeenCalled();
  });

  it("surfaces an unreachable queue", async () => {
    enqueueBackup.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(createApplicationBackup("org_1", "app_1")).rejects.toBeInstanceOf(
      QueueUnavailableError,
    );
  });

  it("only restores a finished backup of the caller's organization", async () => {
    selectJob.mockResolvedValue({ ...backup, organizationId: "org_other" });
    await expect(requestApplicationRestore("org_1", "b1")).rejects.toThrow("Backup not found");

    selectJob.mockResolvedValue({ ...backup, status: "running" });
    await expect(requestApplicationRestore("org_1", "b1")).rejects.toThrow(
      "Only a finished backup can be restored",
    );
    expect(enqueueRestore).not.toHaveBeenCalled();
  });

  it("queues a restore and marks it queued", async () => {
    await requestApplicationRestore("org_1", "b1");
    expect(enqueueRestore).toHaveBeenCalledWith("redis://127.0.0.1:6379", "b1");
    expect(updateBackup).toHaveBeenCalledWith({}, "b1", {
      restoreState: "queued",
      restoreNote: "Queued.",
    });
  });

  it("turns zero off and keeps a real schedule", async () => {
    await setApplicationSchedule("org_1", "app_1", { intervalHours: 0, retentionDays: 7 });
    expect(setSchedule).toHaveBeenCalledWith({}, "app_1", {
      intervalHours: null,
      retentionDays: 7,
    });
  });
});
