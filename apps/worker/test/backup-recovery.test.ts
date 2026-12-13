import { beforeEach, describe, expect, it, vi } from "vitest";

const stale = vi.fn();
const update = vi.fn();
const enqueue = vi.fn();
const failed = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectStaleBackups: (...args: unknown[]) => stale(...args),
  updateBackup: (...args: unknown[]) => update(...args),
}));
vi.mock("@enerthya/core/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/queue")>()),
  enqueueBackupJob: (...args: unknown[]) => enqueue(...args),
}));
vi.mock("../src/notify", () => ({
  notifyBackupFailure: async (id: string, error: string) => failed(id, error),
}));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

const { recoverInterruptedBackups } = await import("../src/backup-scheduler");

const NOW = new Date("2026-11-30T12:00:00Z");

describe("backup recovery", () => {
  beforeEach(() => {
    stale.mockReset();
    update.mockReset().mockResolvedValue(undefined);
    enqueue.mockReset().mockResolvedValue(undefined);
    failed.mockReset();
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
});
