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
const failed = vi.fn();
const recovered = vi.fn();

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
  selectExpiredPanelBackups: async () => expired(),
  deletePanelBackup: async (_db: unknown, id: string) => remove(id),
  listenToChannel: vi.fn(),
}));
vi.mock("../src/notify", () => ({
  notifyPanelBackupFailure: async (id: string, error: string) => failed(id, error),
  notifyPanelBackupRecovery: async () => recovered(),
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
vi.mock("@enerthya/core/s3", () => ({ s3ConfigFromEnv: () => null }));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

const { runPanelBackups } = await import("../src/panel-backup");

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
    for (const mock of [finish, remove, verify, failed, recovered])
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
});
