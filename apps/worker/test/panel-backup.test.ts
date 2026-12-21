import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const newest = vi.fn();
const scheduled = vi.fn();
const expired = vi.fn();
const ask = vi.fn();
const finish = vi.fn();
const remove = vi.fn();
const verify = vi.fn();
const exec = vi.fn();
const interrupted = vi.fn(async (): Promise<{ id: string }[]> => []);
const drillSelect = vi.fn();
const drillClaim = vi.fn();
const drillFinish = vi.fn();
const getObject = vi.fn();
const failed = vi.fn();
const recovered = vi.fn();
const drillFailed = vi.fn();
const drillRecovered = vi.fn();
const s3Config = vi.fn();
const putObject = vi.fn();
const deleteObject = vi.fn();

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  withAdvisoryLock: async (_db: unknown, _key: string, run: () => Promise<unknown>) => ({
    locked: true,
    value: await run(),
  }),
  failInterruptedPanelBackups: async () => interrupted(),
  selectPanelBackups: async () => newest(),
  requestPanelBackup: async () => ask(),
  selectScheduledPanelBackup: async () => scheduled(),
  claimPanelBackup: async () => true,
  finishPanelBackup: async (_db: unknown, id: string, values: unknown) => finish(id, values),
  selectPanelBackupNeedingDrill: async () => drillSelect(),
  claimPanelBackupDrill: async (_db: unknown, id: string) => drillClaim(id),
  finishPanelBackupDrill: async (_db: unknown, id: string, values: unknown) =>
    drillFinish(id, values),
  selectExpiredPanelBackups: async () => expired(),
  deletePanelBackup: async (_db: unknown, id: string) => remove(id),
  listenToChannel: vi.fn(),
}));
vi.mock("@enerthya/core/s3", () => ({
  s3ConfigFromEnv: () => s3Config(),
  getObject: async (...args: unknown[]) => getObject(...args),
  putObject: async (...args: unknown[]) => putObject(...args),
  deleteObject: async (...args: unknown[]) => deleteObject(...args),
}));
vi.mock("../src/notify", () => ({
  notifyPanelBackupFailure: async (id: string, error: string) => failed(id, error),
  notifyPanelBackupRecovery: async () => recovered(),
  notifyPanelBackupDrillFailure: async (id: string, error: string) => drillFailed(id, error),
  notifyPanelBackupDrillRecovery: async (id: string) => drillRecovered(id),
}));
vi.mock("@enerthya/core/runtime", () => ({
  connectRuntime: async () => ({
    client: {
      listContainers: async () => [
        { Id: "other", Image: "redis:7", Ports: [{ PublicPort: 6379 }] },
        { Id: "panel-db", Image: "postgres:17-alpine", Ports: [{ PublicPort: 15432 }] },
      ],
    },
  }),
  execCapture: async (_client: unknown, id: string, command: string[]) => exec(id, command),
}));
vi.mock("../src/database-snapshot", () => ({
  withDatabaseSnapshot: async (
    _client: unknown,
    _id: string,
    _target: unknown,
    work: (snapshot: unknown) => Promise<unknown>,
  ) =>
    work({
      id: "0-1-1",
      rows: [
        { table: "session", rows: 4 },
        { table: "user", rows: 2 },
      ],
    }),
}));
vi.mock("../src/dump-verification", () => ({
  verifyDump: async (...args: unknown[]) => verify(...args),
}));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

const { runPanelBackups, runPanelBackupDrill } = await import("../src/panel-backup");

describe("runPanelBackups", () => {
  let directory = "";
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "enerthya-copies-"));
    vi.stubEnv("DATABASE_URL", "postgres://enerthya:pw@127.0.0.1:15432/enerthya");
    newest.mockReset().mockResolvedValue([]);
    scheduled.mockReset().mockResolvedValue({ id: "copy-1" });
    expired.mockReset().mockResolvedValue([]);
    ask.mockReset().mockResolvedValue(true);
    exec.mockReset().mockResolvedValue({ code: 0, output: Buffer.from("PGDMP") });
    s3Config.mockReset().mockReturnValue(null);
    getObject.mockReset();
    putObject.mockReset();
    deleteObject.mockReset();
    drillSelect.mockReset().mockResolvedValue(null);
    drillClaim.mockReset().mockResolvedValue(true);
    drillFinish.mockReset().mockResolvedValue(undefined);
    for (const mock of [finish, remove, verify, failed, recovered, drillFailed, drillRecovered])
      mock.mockReset().mockResolvedValue(undefined);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  it("leaves sessions out of the copy, and expects them gone when it verifies", async () => {
    await runPanelBackups(directory);
    const [container, command] = exec.mock.calls[0] ?? [];
    expect(container).toBe("panel-db");
    expect(command).toEqual(
      expect.arrayContaining([
        "--snapshot=0-1-1",
        "--exclude-table-data=public.session",
        "--exclude-table-data=public.verification",
      ]),
    );
    expect(verify.mock.calls[0]?.[1]).toMatchObject({
      image: "postgres:17-alpine",
      expected: [
        { table: "session", rows: 0 },
        { table: "user", rows: 2 },
      ],
    });
    expect(finish.mock.calls[0]?.[1]).toMatchObject({ status: "succeeded", destination: "local" });
    expect(await readdir(directory)).toEqual(["copy-1.dump"]);
    expect(recovered).toHaveBeenCalledOnce();
    expect(failed).not.toHaveBeenCalled();
  });

  it("reports a copy whose worker died", async () => {
    interrupted.mockResolvedValueOnce([{ id: "copy-0" }]);
    scheduled.mockResolvedValue(null);
    await runPanelBackups(directory);
    expect(failed).toHaveBeenCalledExactlyOnceWith(
      "copy-0",
      "Interrupted before the backup finished.",
    );
  });

  it("keeps no file that did not restore", async () => {
    verify.mockRejectedValue(new Error("Restore verification failed"));
    await runPanelBackups(directory);
    expect(finish.mock.calls[0]?.[1]).toEqual({
      status: "failed",
      error: "Restore verification failed",
    });
    expect(failed).toHaveBeenCalledExactlyOnceWith("copy-1", "Restore verification failed");
    expect(recovered).not.toHaveBeenCalled();
    expect(await readdir(directory)).toEqual([]);
  });

  it("says so when the database is not on this host", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://u:p@db.example.com:5432/enerthya");
    await runPanelBackups(directory);
    expect(finish.mock.calls[0]?.[1]).toMatchObject({
      status: "failed",
      error: expect.stringMatching(/does not run in a container on this host/),
    });
  });

  it("drops an old copy by its id, and keeps the row when the file stays", async () => {
    await writeFile(join(directory, "old.dump"), "PGDMP");
    expired.mockResolvedValue([
      { id: "old", storagePath: "/etc/hostname" },
      { id: "in-a-bucket", storagePath: "s3://gone/panel-backups/x.dump" },
    ]);
    await runPanelBackups(directory);
    expect(await readdir(directory)).toEqual(["copy-1.dump"]);
    expect(remove.mock.calls).toEqual([["old"]]);
  });

  describe("runPanelBackupDrill", () => {
    const old = (hours: number): Date => new Date(Date.now() - hours * 3_600_000);
    const offsite = (overrides: Partial<Record<string, unknown>> = {}) => ({
      id: "offsite-1",
      status: "succeeded",
      destination: "s3",
      storagePath: "s3://backups/panel-backups/offsite.dump",
      sourceImage: "postgres:17-alpine",
      tableCounts: [{ table: "user", rows: 2 }],
      createdAt: old(48),
      ...overrides,
    });

    it("downloads an off-site copy and restores it, comparing the stored counts", async () => {
      const row = offsite();
      drillSelect.mockResolvedValue(row);
      drillClaim.mockResolvedValue(true);
      getObject.mockResolvedValue(Buffer.from("PGDMP"));
      s3Config.mockReturnValue({
        endpoint: "https://s3.example.com",
        bucket: "backups",
        region: "auto",
        accessKeyId: "access",
        secretAccessKey: "secret",
      });

      await runPanelBackupDrill();

      expect(getObject).toHaveBeenCalledWith(
        expect.objectContaining({ bucket: "backups" }),
        "panel-backups/offsite.dump",
      );
      expect(verify.mock.calls.at(-1)?.[1]).toMatchObject({
        id: "offsite-1",
        fileName: "offsite-1.dump",
        image: "postgres:17-alpine",
        expected: [{ table: "user", rows: 2 }],
      });
      expect(drillFinish).toHaveBeenCalledWith("offsite-1", {
        drillState: "succeeded",
        drillNote: "1 table, 2 rows matched",
      });
      expect(drillRecovered).toHaveBeenCalledWith("offsite-1");
      expect(drillFailed).not.toHaveBeenCalled();
    });

    it("leaves a copy that is still new alone", async () => {
      drillSelect.mockResolvedValue(offsite({ createdAt: new Date() }));

      await runPanelBackupDrill();

      expect(drillClaim).not.toHaveBeenCalled();
      expect(getObject).not.toHaveBeenCalled();
      expect(drillFinish).not.toHaveBeenCalled();
    });

    it("does not start a drill another worker already holds", async () => {
      drillSelect.mockResolvedValue(offsite());
      drillClaim.mockResolvedValue(false);

      await runPanelBackupDrill();

      expect(getObject).not.toHaveBeenCalled();
      expect(drillFinish).not.toHaveBeenCalled();
    });

    it("records a failed drill and says so", async () => {
      drillSelect.mockResolvedValue(offsite());
      drillClaim.mockResolvedValue(true);
      getObject.mockResolvedValue(Buffer.from("PGDMP"));
      s3Config.mockReturnValue({
        endpoint: "https://s3.example.com",
        bucket: "backups",
        region: "auto",
        accessKeyId: "access",
        secretAccessKey: "secret",
      });
      verify.mockRejectedValue(
        new Error(
          'Restore verification failed: the table "user" has 2 rows in the source and 1 in the restored copy',
        ),
      );

      await runPanelBackupDrill();

      expect(drillFinish).toHaveBeenCalledWith(
        "offsite-1",
        expect.objectContaining({ drillState: "failed" }),
      );
      expect(drillFailed).toHaveBeenCalledExactlyOnceWith(
        "offsite-1",
        expect.stringMatching(/Restore verification failed/),
      );
      expect(drillRecovered).not.toHaveBeenCalled();
    });

    it("refuses a copy whose bucket is not configured", async () => {
      drillSelect.mockResolvedValue(offsite());
      s3Config.mockReturnValue(null);

      await runPanelBackupDrill();

      expect(drillFinish).toHaveBeenCalledWith("offsite-1", {
        drillState: "failed",
        drillNote: "The bucket that holds this copy is not configured.",
      });
      expect(getObject).not.toHaveBeenCalled();
      expect(drillFailed).toHaveBeenCalledExactlyOnceWith(
        "offsite-1",
        "The bucket that holds this copy is not configured.",
      );
    });
  });
});
