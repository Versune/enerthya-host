import { beforeEach, describe, expect, it, vi } from "vitest";

const selectDatabaseEnvironments = vi.fn(
  async (_db: unknown, _environmentId: string) => new Map<string, string[]>(),
);
const databaseRowShape: {
  id: string;
  name: string;
  engine: string;
  version: string;
  volumeName: string;
  credentialsEncrypted: string;
  serverId: string | null;
} | null = null;
const selectManagedDatabaseForWorker = vi.fn(
  async (_db: unknown, _id: string): Promise<typeof databaseRowShape> => null,
);
const selectNewestSuccessfulBackupId = vi.fn(
  async (_db: unknown, _id: string): Promise<string | null> => null,
);
const selectBackupJob = vi.fn(
  async (
    _db: unknown,
    _id: string,
  ): Promise<{
    id: string;
    databaseId: string;
    engine: string;
    version: string;
    status: string;
    destination: string;
    storagePath: string | null;
    tableCounts: { table: string; rows: number }[] | null;
    organizationId: string;
    serverId: string | null;
  } | null> => null,
);

vi.mock("@enerthya/db", () => ({
  getDb: () => ({ $client: (...args: unknown[]) => undefined }),
  selectDatabaseEnvironments: (db: unknown, env: string) => selectDatabaseEnvironments(db, env),
  selectManagedDatabaseForWorker: (db: unknown, id: string) =>
    selectManagedDatabaseForWorker(db, id),
  selectNewestSuccessfulBackupId: (db: unknown, id: string) =>
    selectNewestSuccessfulBackupId(db, id),
  selectBackupJob: (db: unknown, id: string) => selectBackupJob(db, id),
}));

vi.mock("@enerthya/core/crypto", () => ({
  decryptSecret: (value: string) => value,
}));

vi.mock("../src/backup", () => ({
  readStoredDump: vi.fn(async () => Buffer.from("dump")),
}));

vi.mock("../src/dump-verification", () => ({
  tableRowCounts: (client: unknown, id: string, db: string, user: string) =>
    tableRowCounts(client, id, db, user),
}));

vi.mock("../src/mysql", () => ({
  mysqlRestoreFile: vi.fn(async () => undefined),
  mysqlTableRowCounts: vi.fn(async () => []),
  waitForMysql: vi.fn(async () => undefined),
}));

const createAndStart = vi.fn(async (_client: unknown, _config: unknown) => ({
  id: "db-container",
}));
const ensureVolume = vi.fn(async (_client: unknown, _volume: string) => undefined);
const removeVolume = vi.fn(async (_client: unknown, _volume: string) => undefined);
const ensureNetwork = vi.fn(async (_client: unknown, _name: string) => "enerthya-drill-test");
const connectToNetwork = vi.fn(
  async (_client: unknown, _network: string, _id: string) => undefined,
);
const removeNetwork = vi.fn(async (_client: unknown, _network: string) => undefined);
const stopAndRemove = vi.fn(async (_client: unknown, _id: string) => undefined);
const execInContainer = vi.fn(async (_client: unknown, _id: string, _command: string[]) => 0);
const execCapture = vi.fn(async (_client: unknown, _id: string, _command: string[]) => ({
  code: 0,
  output: Buffer.alloc(0),
}));
const listContainers = vi.fn(async (_options: unknown) => [] as unknown[]);
const tableRowCounts = vi.fn(
  async (_client: unknown, _id: string, _database: string, _user: string) => [
    { table: "users", rows: 3 },
  ],
);

vi.mock("@enerthya/core/runtime", () => ({
  connectToNetwork: (client: unknown, network: string, id: string) =>
    connectToNetwork(client, network, id),
  createAndStart: (client: unknown, config: unknown) => createAndStart(client, config),
  ensureNetwork: (client: unknown, name: string) => ensureNetwork(client, name),
  ensureVolume: (client: unknown, volume: string) => ensureVolume(client, volume),
  execCapture: (client: unknown, id: string, command: string[]) => execCapture(client, id, command),
  execInContainer: (client: unknown, id: string, command: string[]) =>
    execInContainer(client, id, command),
  removeNetwork: (client: unknown, name: string) => removeNetwork(client, name),
  removeVolume: (client: unknown, volume: string) => removeVolume(client, volume),
  stopAndRemove: (client: unknown, id: string) => stopAndRemove(client, id),
}));

const { drillEnvironmentDatabases } = await import("../src/application-db-drill");

const databaseRow = {
  id: "db-1",
  name: "app-db",
  engine: "postgres",
  version: "16",
  volumeName: "enerthya-db-db-1",
  credentialsEncrypted: JSON.stringify({
    username: "app",
    password: "pw",
    database: "appdb",
  }),
  serverId: null,
};

const backupRow = {
  id: "b1",
  databaseId: "db-1",
  engine: "postgres",
  version: "16",
  status: "succeeded",
  destination: "local",
  storagePath: "/tmp/dump.dump",
  tableCounts: [{ table: "users", rows: 3 }],
  organizationId: "org-1",
  serverId: null,
};

const runtime = {
  client: {
    listContainers: listContainers,
    getContainer: () => ({ putArchive: vi.fn(async () => undefined) }),
  },
} as never;

function envWith(...ids: string[]) {
  selectDatabaseEnvironments.mockResolvedValue(new Map([["env-1", ids]]));
}

beforeEach(() => {
  vi.clearAllMocks();
  selectManagedDatabaseForWorker.mockResolvedValue(databaseRow as never);
  selectNewestSuccessfulBackupId.mockResolvedValue("b1");
  selectBackupJob.mockResolvedValue(backupRow as never);
  listContainers.mockResolvedValue([]);
  execInContainer.mockResolvedValue(0);
  execCapture.mockResolvedValue({ code: 0, output: Buffer.alloc(0) });
  tableRowCounts.mockResolvedValue([{ table: "users", rows: 3 }]);
});

describe("drillEnvironmentDatabases", () => {
  it("skips when the environment has no managed database", async () => {
    envWith();

    const outcome = await drillEnvironmentDatabases({
      runtime,
      organizationId: "org-1",
      environmentId: "env-1",
      network: "enerthya-drill-test",
      runId: "b1",
    });

    expect(outcome).toEqual({ skipped: "the environment has no managed database" });
    expect(createAndStart).not.toHaveBeenCalled();
  });

  it("skips when a database has no finished backup", async () => {
    envWith("db-1");
    selectNewestSuccessfulBackupId.mockResolvedValue(null);

    const outcome = await drillEnvironmentDatabases({
      runtime,
      organizationId: "org-1",
      environmentId: "env-1",
      network: "enerthya-drill-test",
      runId: "b1",
    });

    expect(outcome).toEqual({ skipped: "database app-db has no finished backup" });
    expect(createAndStart).not.toHaveBeenCalled();
  });

  it("skips an engine the app drill does not restore", async () => {
    envWith("db-1");
    selectManagedDatabaseForWorker.mockResolvedValue({ ...databaseRow, engine: "mongo" } as never);
    selectBackupJob.mockResolvedValue({ ...backupRow, engine: "mongo" } as never);

    const outcome = await drillEnvironmentDatabases({
      runtime,
      organizationId: "org-1",
      environmentId: "env-1",
      network: "enerthya-drill-test",
      runId: "b1",
    });

    expect(outcome).toEqual({
      skipped: "database app-db uses mongo, which the app drill does not restore yet",
    });
  });

  it("skips when the target already runs one of these databases", async () => {
    envWith("db-1");
    listContainers.mockResolvedValue([{ Id: "other" }]);

    const outcome = await drillEnvironmentDatabases({
      runtime,
      organizationId: "org-1",
      environmentId: "env-1",
      network: "enerthya-drill-test",
      runId: "b1",
    });

    expect(outcome).toEqual({ skipped: "the target already runs one of these databases" });
    expect(ensureNetwork).not.toHaveBeenCalled();
  });

  it("restores each database into a throwaway server and reports the containers", async () => {
    envWith("db-1");

    const outcome = await drillEnvironmentDatabases({
      runtime,
      organizationId: "org-1",
      environmentId: "env-1",
      network: "enerthya-drill-test",
      runId: "b1",
    });

    expect(outcome).toEqual({
      summary: "1 database(s) restored from their backups",
      containers: [{ id: "db-container", volume: "enerthya-drill-b1-0" }],
    });
    expect(createAndStart).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        name: "enerthya-db-db-1",
        volumes: expect.arrayContaining([
          expect.objectContaining({ source: "enerthya-drill-b1-0" }),
        ]),
      }),
    );
    expect(connectToNetwork).toHaveBeenCalledWith(
      expect.anything(),
      "enerthya-drill-test",
      "db-container",
    );
    expect(execCapture).toHaveBeenCalledWith(
      expect.anything(),
      "db-container",
      expect.arrayContaining(["pg_restore", "-d", "appdb"]),
    );
  });

  it("cleans up and rethrows when the restored rows do not match", async () => {
    envWith("db-1");
    tableRowCounts.mockResolvedValue([{ table: "users", rows: 4 }]);

    await expect(
      drillEnvironmentDatabases({
        runtime,
        organizationId: "org-1",
        environmentId: "env-1",
        network: "enerthya-drill-test",
        runId: "b1",
      }),
    ).rejects.toThrow(/Restore verification failed for app-db/);

    expect(stopAndRemove).toHaveBeenCalledWith(expect.anything(), "db-container");
    expect(removeVolume).toHaveBeenCalledWith(expect.anything(), "enerthya-drill-b1-0");
    expect(removeNetwork).toHaveBeenCalledWith(expect.anything(), "enerthya-drill-test");
  });
});
