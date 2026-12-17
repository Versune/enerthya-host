import { rm } from "node:fs/promises";
import { deleteObject, type S3Config, s3ConfigFromEnv } from "@enerthya/core/s3";
import { deleteBackupRecord, getDb, selectBackupsCreatedBefore } from "@enerthya/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyRetention } from "../src/backup-scheduler";

vi.mock("node:fs/promises", () => ({ rm: vi.fn() }));
vi.mock("@enerthya/core/s3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/s3")>()),
  deleteObject: vi.fn(),
  s3ConfigFromEnv: vi.fn(),
}));
vi.mock("@enerthya/db", () => ({
  deleteApplicationBackupRecord: vi.fn(),
  deleteBackupRecord: vi.fn(),
  getDb: vi.fn(() => ({})),
  selectApplicationBackupsCreatedBefore: vi.fn(async () => []),
  selectBackupsCreatedBefore: vi.fn(),
  selectNewestSuccessfulApplicationBackupId: vi.fn(async () => "newest"),
  selectNewestSuccessfulBackupId: vi.fn(async () => "newest"),
  selectScheduledApplications: vi.fn(async () => []),
  selectScheduledDatabases: vi.fn(async () => [
    { id: "db-1", retentionDays: 7, organizationId: "org_1" },
  ]),
  selectStorageProviderForOrganization: vi.fn(async () => null),
}));
vi.mock("../src/log", () => ({ logger: { warn: vi.fn() } }));

const NOW = new Date("2026-05-01T00:00:00Z");
const EXPIRED = new Date("2026-04-01T00:00:00Z");
const S3: S3Config = {
  endpoint: "https://objects.example.test",
  bucket: "backups",
  region: "auto",
  accessKeyId: "test",
  secretAccessKey: "test",
};

describe("backup retention", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(s3ConfigFromEnv).mockReturnValue(S3);
    vi.mocked(deleteObject).mockResolvedValue(undefined);
  });

  it.each([
    { storagePath: "s3://backups/backups/db-1/expired.dump", configuration: null },
    { storagePath: "s3://old-bucket/backups/db-1/expired.dump", configuration: S3 },
    { storagePath: "s3://backups/", configuration: S3 },
    { storagePath: null, configuration: S3 },
  ])("keeps the record when the remote location cannot be resolved", async (testCase) => {
    vi.mocked(s3ConfigFromEnv).mockReturnValue(testCase.configuration);
    vi.mocked(selectBackupsCreatedBefore).mockResolvedValue([
      { id: "expired", createdAt: EXPIRED, destination: "s3", storagePath: testCase.storagePath },
    ]);

    expect(await applyRetention(NOW)).toBe(0);
    expect(deleteObject).not.toHaveBeenCalled();
    expect(rm).not.toHaveBeenCalled();
    expect(deleteBackupRecord).not.toHaveBeenCalled();
  });

  it("cleans up expired remote and local backups and retains the newest success", async () => {
    vi.mocked(selectBackupsCreatedBefore).mockResolvedValue([
      {
        id: "newest",
        createdAt: EXPIRED,
        destination: "s3",
        storagePath: "s3://backups/backups/db-1/newest.dump",
      },
      {
        id: "remote",
        createdAt: EXPIRED,
        destination: "s3",
        storagePath: "s3://backups/backups/db-1/expired.dump",
      },
      {
        id: "local",
        createdAt: EXPIRED,
        destination: "local",
        storagePath: "/backups/db-1/expired.dump",
      },
    ]);

    expect(await applyRetention(NOW)).toBe(2);
    expect(deleteObject).toHaveBeenCalledExactlyOnceWith(S3, "backups/db-1/expired.dump");
    expect(rm).toHaveBeenCalledExactlyOnceWith("/backups/db-1/expired.dump", { force: true });
    expect(deleteBackupRecord).toHaveBeenCalledTimes(2);
    expect(deleteBackupRecord).toHaveBeenCalledWith(getDb(), "remote");
    expect(deleteBackupRecord).toHaveBeenCalledWith(getDb(), "local");
  });

  it("retains the record when the bucket refuses deletion", async () => {
    vi.mocked(selectBackupsCreatedBefore).mockResolvedValue([
      {
        id: "remote",
        createdAt: EXPIRED,
        destination: "s3",
        storagePath: "s3://backups/backups/db-1/expired.dump",
      },
    ]);
    vi.mocked(deleteObject).mockRejectedValue(new Error("Delete failed"));

    expect(await applyRetention(NOW)).toBe(0);
    expect(deleteBackupRecord).not.toHaveBeenCalled();
  });
});
