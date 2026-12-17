import { beforeEach, describe, expect, it, vi } from "vitest";

const stale = vi.fn();
const appStale = vi.fn();
const update = vi.fn();
const updateApp = vi.fn();
const enqueue = vi.fn();
const enqueueApp = vi.fn();
const failed = vi.fn();
const appFailed = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectStaleBackups: (...args: unknown[]) => stale(...args),
  selectStaleApplicationBackups: (...args: unknown[]) => appStale(...args),
  updateBackup: (...args: unknown[]) => update(...args),
  updateApplicationBackup: (...args: unknown[]) => updateApp(...args),
}));
vi.mock("@enerthya/core/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/queue")>()),
  enqueueBackupJob: (...args: unknown[]) => enqueue(...args),
  enqueueApplicationBackupJob: (...args: unknown[]) => enqueueApp(...args),
}));
vi.mock("../src/notify", () => ({
  notifyBackupFailure: async (id: string, error: string) => failed(id, error),
  notifyApplicationBackupFailure: async (id: string, error: string) => appFailed(id, error),
}));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

const { recoverInterruptedBackups } = await import("../src/backup-scheduler");

const NOW = new Date("2026-11-30T12:00:00Z");

describe("backup recovery", () => {
  beforeEach(() => {
    stale.mockReset();
    appStale.mockReset().mockResolvedValue([]);
    update.mockReset().mockResolvedValue(undefined);
    updateApp.mockReset().mockResolvedValue(undefined);
    enqueue.mockReset().mockResolvedValue(undefined);
    enqueueApp.mockReset().mockResolvedValue(undefined);
    failed.mockReset();
    appFailed.mockReset();
  });

  it("re-enqueues stale scheduled backups and fails stale running ones", async () => {
    stale.mockImplementation(async (_db, status: string) =>
      status === "scheduled" ? [{ id: "b1" }] : [{ id: "b2" }],
    );

    await expect(recoverInterruptedBackups("redis://queue", NOW)).resolves.toEqual({
      requeued: 1,
      failed: 1,
    });
    expect(stale).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      "scheduled",
      new Date("2026-11-30T11:50:00Z"),
    );
    expect(stale).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      "running",
      new Date("2026-11-30T11:30:00Z"),
    );
    expect(enqueue).toHaveBeenCalledExactlyOnceWith("redis://queue", "b1");
    expect(update).toHaveBeenCalledExactlyOnceWith(expect.anything(), "b2", {
      status: "failed",
      finishedAt: NOW,
      error: "Interrupted before the backup finished.",
    });
    expect(failed).toHaveBeenCalledExactlyOnceWith("b2", "Interrupted before the backup finished.");
  });

  it("does nothing when every backup is accounted for", async () => {
    stale.mockResolvedValue([]);
    await expect(recoverInterruptedBackups("redis://queue", NOW)).resolves.toEqual({
      requeued: 0,
      failed: 0,
    });
    expect(enqueue).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("re-enqueues a stale application backup and fails one that was left running", async () => {
    stale.mockResolvedValue([]);
    appStale.mockImplementation(async (_db, status: string) =>
      status === "scheduled" ? [{ id: "ab1" }] : [{ id: "ab2" }],
    );

    await expect(recoverInterruptedBackups("redis://queue", NOW)).resolves.toEqual({
      requeued: 1,
      failed: 1,
    });
    expect(enqueueApp).toHaveBeenCalledExactlyOnceWith("redis://queue", "ab1");
    expect(updateApp).toHaveBeenCalledExactlyOnceWith(expect.anything(), "ab2", {
      status: "failed",
      finishedAt: NOW,
      error: "Interrupted before the backup finished.",
    });
    expect(appFailed).toHaveBeenCalledExactlyOnceWith(
      "ab2",
      "Interrupted before the backup finished.",
    );
  });
});
