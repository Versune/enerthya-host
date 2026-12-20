import { beforeEach, describe, expect, it, vi } from "vitest";

const selectJob = vi.fn();
const updateBackup = vi.fn();
const putObject = vi.fn();
const deleteObject = vi.fn();
const connectServer = vi.fn();
const verifyDump = vi.fn();
const execCapture = vi.fn();

const S3 = {
  endpoint: "https://objects.example.test",
  bucket: "backups",
  region: "auto",
  accessKeyId: "test",
  secretAccessKey: "test",
};

vi.mock("@enerthya/db", () => ({
  getDb: () => ({ $client: () => [{ id: "b1" }] }),
  selectBackupJob: (...args: unknown[]) => selectJob(...args),
  updateBackup: (...args: unknown[]) => updateBackup(...args),
}));
vi.mock("@enerthya/core/crypto", () => ({
  encryptBackup: (bytes: Buffer) => bytes,
  decryptBackup: (bytes: Buffer) => bytes,
  decryptSecret: () =>
    JSON.stringify({ username: "postgres", password: "secret", database: "app" }),
}));
vi.mock("@enerthya/core/s3", () => ({
  putObject: (...args: unknown[]) => putObject(...args),
  deleteObject: (...args: unknown[]) => deleteObject(...args),
}));
vi.mock("@enerthya/core/runtime", () => ({
  execCapture: (...args: unknown[]) => execCapture(...args),
}));
vi.mock("../src/server-runtime", () => ({
  connectServerById: (id: string | null) => connectServer(id),
}));
vi.mock("../src/storage-provider", () => ({
  resolveS3Config: vi.fn(async () => S3),
}));
vi.mock("../src/database-snapshot", () => ({
  withDatabaseSnapshot: vi.fn(
    async (
      _client: unknown,
      _container: string,
      _credentials: unknown,
      work: (snapshot: unknown) => Promise<unknown>,
    ) => work({ id: "1-2", rows: [{ table: "users", rows: 1 }] }),
  ),
}));
vi.mock("../src/dump-verification", () => ({
  verifyDump: (...args: unknown[]) => verifyDump(...args),
  verifyMongoDump: vi.fn(),
  verifyMysqlDump: vi.fn(),
  verifyRedisDump: vi.fn(),
  tableRowCounts: vi.fn(),
}));
vi.mock("../src/mongo", () => ({
  mongoCollectionCounts: vi.fn(),
  mongoDropDatabase: vi.fn(),
  mongoDumpArchive: vi.fn(),
  mongoRestoreArchive: vi.fn(),
}));
vi.mock("../src/mysql", () => ({
  mysqlCreateDatabase: vi.fn(),
  mysqlDropDatabase: vi.fn(),
  mysqlEnv: vi.fn(),
  mysqlRestoreFile: vi.fn(),
  mysqlTableRowCounts: vi.fn(),
}));
vi.mock("../src/redis", () => ({
  redisGenerateRdb: vi.fn(),
  redisKeyDigest: vi.fn(),
  redisStartThrowaway: vi.fn(),
}));
vi.mock("../src/notify", () => ({
  notifyBackupFailure: vi.fn(),
  notifyBackupRecovery: vi.fn(),
}));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

process.env.ENERTHYA_BACKUP_DIR = "/tmp/enerthya-backup-upload-cleanup";
const { runBackup } = await import("../src/backup");

describe("backup upload cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectJob.mockResolvedValue({
      id: "b1",
      databaseId: "db-1",
      organizationId: "org-1",
      engine: "postgres",
      version: "16",
      serverId: null,
      credentialsEncrypted: "encrypted",
      status: "scheduled",
      destination: "local",
      storagePath: null,
      contentDigest: null,
      tableCounts: null,
      restoreState: null,
      restoredDatabase: null,
    });
    connectServer.mockResolvedValue({
      client: {
        listContainers: vi.fn(async () => [{ Id: "source" }]),
      },
    });
    putObject.mockResolvedValue(undefined);
    deleteObject.mockResolvedValue(undefined);
    execCapture.mockResolvedValue({ code: 0, output: Buffer.alloc(0) });
    verifyDump.mockResolvedValue(undefined);
    updateBackup.mockImplementation(
      async (_db: unknown, _id: string, patch: { status?: string }) => {
        if (patch.status === "succeeded") throw new Error("database unavailable");
      },
    );
  });

  it("deletes a remote database dump when the success row cannot be persisted", async () => {
    await expect(runBackup("b1")).rejects.toThrow("database unavailable");
    expect(deleteObject).toHaveBeenCalledExactlyOnceWith(S3, "backups/db-1/b1.dump");
    expect(updateBackup).toHaveBeenCalledWith(
      expect.anything(),
      "b1",
      expect.objectContaining({ status: "failed" }),
    );
  });

  it("does not replace the persistence error when remote cleanup fails", async () => {
    deleteObject.mockRejectedValue(new Error("bucket unavailable"));
    await expect(runBackup("b1")).rejects.toThrow("database unavailable");
  });
});
