import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tar from "tar-fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const selectJob = vi.fn();
const updateBackup = vi.fn(async (_db: unknown, _id: string, _patch: unknown) => undefined);
const hasActiveDeployment = vi.fn(async (_db: unknown, _id: string) => false);
const claim = vi.fn();
const connectServer = vi.fn();
const imageExists = vi.fn(async (_client: unknown, _ref: string) => true);
const pullImage = vi.fn(async (_client: unknown, _ref: string) => undefined);
const createAndStart = vi.fn();
const execCapture = vi.fn();
const listApplicationContainers = vi.fn();
const stopAndRemove = vi.fn(async (_client: unknown, _id: string) => undefined);
const inspectVolume = vi.fn(
  async (_client: unknown, _name: string): Promise<{ labels: Record<string, string> } | null> => ({
    labels: {},
  }),
);
const ensureVolume = vi.fn(async (_client: unknown, _name: string, _labels?: unknown) => undefined);
const removeVolume = vi.fn(async (_client: unknown, _name: string) => undefined);
const notifyFailure = vi.fn(async (_id: string, _error?: string) => undefined);
const notifyRecovery = vi.fn(async (_id: string) => undefined);
const notifyDrillFailure = vi.fn(async (_id: string, _error?: string) => undefined);
const notifyDrillRecovery = vi.fn(async (_id: string) => undefined);
const selectApplicationServers = vi.fn(async (_db: unknown, _applicationId: string) => []);
const selectEncryptedEnvVars = vi.fn(
  async (
    _db: unknown,
    _applicationId: string,
  ): Promise<{ key: string; valueEncrypted: string; isBuildTime: boolean }[]> => [],
);
const selectCrossHostCandidate = vi.fn(
  async (
    _db: unknown,
    _now: Date,
  ): Promise<{ id: string; applicationId: string; serverId: string | null } | null> => null,
);
const claimDrill = vi.fn(async (_db: unknown, _id: string) => false);
const removeNetwork = vi.fn(async (_client: unknown, _network: string) => undefined);
const drillDatabases = vi.fn(async (_args: unknown) => ({
  summary: "1 database(s) restored from their backups",
  containers: [{ id: "db-container", volume: "enerthya-drill-b1" }],
}));
const putObject = vi.fn(async () => undefined);
const deleteObject = vi.fn(async () => undefined);
const S3 = {
  endpoint: "https://objects.example.test",
  bucket: "backups",
  region: "auto",
  accessKeyId: "test",
  secretAccessKey: "test",
};

vi.mock("@enerthya/core/crypto", () => ({
  encryptBackup: (bytes: Buffer) => bytes,
  decryptBackup: (bytes: Buffer) => bytes,
  decryptSecret: (value: string) => value,
}));

vi.mock("@enerthya/db", () => ({
  getDb: () => ({ $client: (...args: unknown[]) => claim(...args) }),
  selectApplicationBackupJob: (db: unknown, id: string) => selectJob(db, id),
  updateApplicationBackup: (db: unknown, id: string, patch: unknown) => updateBackup(db, id, patch),
  applicationHasActiveDeployment: (db: unknown, id: string) => hasActiveDeployment(db, id),
  selectApplicationBackupFiles: vi.fn(async () => []),
  selectStorageProviderForOrganization: vi.fn(async () => null),
  selectApplicationServers: (db: unknown, applicationId: string) =>
    selectApplicationServers(db, applicationId),
  selectEncryptedEnvVars: (db: unknown, applicationId: string) =>
    selectEncryptedEnvVars(db, applicationId),
  selectCrossHostDrillCandidate: (db: unknown, now: Date) => selectCrossHostCandidate(db, now),
  claimApplicationBackupDrill: (db: unknown, id: string) => claimDrill(db, id),
}));

vi.mock("@enerthya/core/runtime", () => ({
  imageExists: (client: unknown, ref: string) => imageExists(client, ref),
  pullImage: (client: unknown, ref: string) => pullImage(client, ref),
  createAndStart: (...args: unknown[]) => createAndStart(...args),
  execCapture: (...args: unknown[]) => execCapture(...args),
  listApplicationContainers: (...args: unknown[]) => listApplicationContainers(...args),
  stopAndRemove: (client: unknown, id: string) => stopAndRemove(client, id),
  inspectVolume: (client: unknown, name: string) => inspectVolume(client, name),
  ensureVolume: (client: unknown, name: string, labels?: unknown) =>
    ensureVolume(client, name, labels),
  removeVolume: (client: unknown, name: string) => removeVolume(client, name),
  removeNetwork: (client: unknown, network: string) => removeNetwork(client, network),
}));

vi.mock("../src/server-runtime", () => ({
  connectServerById: (id: string | null) => connectServer(id),
}));
vi.mock("../src/application-db-drill", () => ({
  drillEnvironmentDatabases: (args: unknown) => drillDatabases(args),
}));

vi.mock("../src/notify", () => ({
  notifyApplicationBackupFailure: (id: string, error: string) => notifyFailure(id, error),
  notifyApplicationBackupRecovery: (id: string) => notifyRecovery(id),
  notifyApplicationBackupDrillFailure: (id: string, error: string) => notifyDrillFailure(id, error),
  notifyApplicationBackupDrillRecovery: (id: string) => notifyDrillRecovery(id),
}));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../src/storage-provider", () => ({
  resolveS3Config: vi.fn(async () => S3),
}));
vi.mock("@enerthya/core/s3", () => ({
  putObject,
  deleteObject,
}));

process.env.ENERTHYA_BACKUP_DIR = "/tmp/enerthya-application-backup-test";
const {
  runApplicationBackup,
  runApplicationBackupDrill,
  runApplicationRestore,
  runCrossHostApplicationBackupDrill,
} = await import("../src/application-backup");
const { manifestEntry, manifestHash } = await import("@enerthya/core/application-backup");

const DIGEST = "a".repeat(64);
const FILE_LINE = `${DIGEST}  ./file.txt`;
const BACKUP_FILE_LINE = `${createHash("sha256").update("hello").digest("hex")}  ./file.txt`;
const HASH = manifestHash([manifestEntry(DIGEST, "file.txt")]);

const baseJob = {
  id: "b1",
  applicationId: "app-1",
  applicationName: "Grafana",
  environmentId: "env-1",
  organizationId: "org-1",
  serverId: null,
  dataPaths: ["/data"],
  status: "scheduled" as const,
  destination: "local" as const,
  storagePath: null,
  folders: null,
  restoreState: null,
  restoreNote: null,
};

const storedJob = {
  ...baseJob,
  status: "succeeded" as const,
  storagePath: "/tmp/fake.tar",
  dockerImage: null,
  replicas: 1,
  volumes: null,
  registryUsername: null,
  registryTokenEncrypted: null,
  registryHost: null,
  folders: [
    { path: "/data", volume: "enerthya-app-app-1-data", files: 1, bytes: 5, manifestHash: HASH },
  ],
};

describe("runApplicationBackup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    claim.mockResolvedValue([{ id: "b1" }]);
    updateBackup.mockResolvedValue(undefined);
    notifyFailure.mockResolvedValue(undefined);
    notifyRecovery.mockResolvedValue(undefined);
    inspectVolume.mockResolvedValue({ labels: {} });
    hasActiveDeployment.mockResolvedValue(false);
    imageExists.mockResolvedValue(true);
    pullImage.mockResolvedValue(undefined);
    putObject.mockResolvedValue(undefined);
    deleteObject.mockResolvedValue(undefined);
  });

  it("refuses an application without data folders and records why", async () => {
    selectJob.mockResolvedValue({ ...baseJob, dataPaths: null });

    await expect(runApplicationBackup("b1")).rejects.toThrow(/no data folders/);
    expect(updateBackup).toHaveBeenCalledWith(
      expect.anything(),
      "b1",
      expect.objectContaining({
        status: "failed",
        error: "This application has no data folders to back up.",
      }),
    );
    expect(notifyFailure).toHaveBeenCalledWith(
      "b1",
      "This application has no data folders to back up.",
    );
    expect(connectServer).not.toHaveBeenCalled();
  });

  it("leaves a backup alone when another delivery already claimed it", async () => {
    selectJob.mockResolvedValue(baseJob);
    claim.mockResolvedValue([]);

    await runApplicationBackup("b1");
    expect(updateBackup).not.toHaveBeenCalled();
    expect(notifyFailure).not.toHaveBeenCalled();
  });

  it("fails clearly when the data volume was never created", async () => {
    selectJob.mockResolvedValue(baseJob);
    connectServer.mockResolvedValue({ client: {} });
    inspectVolume.mockResolvedValue(null);

    await expect(runApplicationBackup("b1")).rejects.toThrow(/has no volume yet/);
    expect(updateBackup).toHaveBeenCalledWith(
      expect.anything(),
      "b1",
      expect.objectContaining({ status: "failed" }),
    );
  });

  it("removes an uploaded archive when persisting its success fails", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-backup-upload-test-"));
    let dockerArchiveDir: string | null = null;
    try {
      await mkdir(join(dir, "data"));
      await writeFile(join(dir, "data", "file.txt"), "hello");
      const archiveChunks: Buffer[] = [];
      await new Promise<void>((resolve, reject) => {
        const stream = tar.pack(dir, { entries: ["data"] });
        stream.on("data", (chunk) => archiveChunks.push(chunk));
        stream.on("end", resolve);
        stream.on("error", reject);
      });
      const archiveDir = await mkdtemp(join(tmpdir(), "enerthya-docker-archive-test-"));
      dockerArchiveDir = archiveDir;
      await writeFile(join(archiveDir, "backup.tar"), Buffer.concat(archiveChunks));

      selectJob.mockResolvedValue(baseJob);
      connectServer.mockResolvedValue({
        client: {
          getContainer: vi.fn(() => ({
            putArchive: vi.fn(async (stream: NodeJS.ReadableStream) => {
              for await (const _chunk of stream) {
                // Consume staged files uploaded to the helper.
              }
            }),
            getArchive: vi.fn(async () => tar.pack(archiveDir, { entries: ["backup.tar"] })),
          })),
        },
      });
      createAndStart.mockResolvedValue({ id: "helper-1" });
      execCapture.mockImplementation(
        async (_client: unknown, _container: string, command: string[]) => {
          if (command[0] === "sh" && command[1] === "/tmp/manifest.sh") {
            return { code: 0, output: Buffer.from(`${BACKUP_FILE_LINE}\n`) };
          }
          return { code: 0, output: Buffer.alloc(0) };
        },
      );
      updateBackup.mockImplementation(async (_db: unknown, _id: string, patch: unknown) => {
        if ((patch as { status?: string }).status === "succeeded")
          throw new Error("database unavailable");
      });

      await expect(runApplicationBackup("b1")).rejects.toThrow("database unavailable");
      expect(deleteObject).toHaveBeenCalledExactlyOnceWith(S3, "backups/application-app-1/b1.tar");
    } finally {
      await rm(dir, { recursive: true, force: true });
      if (dockerArchiveDir) await rm(dockerArchiveDir, { recursive: true, force: true });
    }
  });
});

describe("runApplicationRestore", () => {
  const putArchive = vi.fn(
    async (stream: NodeJS.ReadableStream) =>
      await new Promise<void>((resolve, reject) => {
        stream.on("data", () => undefined);
        stream.on("end", () => resolve());
        stream.on("error", reject);
      }),
  );
  const docker = {
    getContainer: vi.fn(() => ({
      stop: vi.fn(async () => undefined),
      start: vi.fn(async () => undefined),
      putArchive,
    })),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    claim.mockResolvedValue([]);
    updateBackup.mockResolvedValue(undefined);
    hasActiveDeployment.mockResolvedValue(false);
    imageExists.mockResolvedValue(true);
    pullImage.mockResolvedValue(undefined);
    inspectVolume.mockResolvedValue({ labels: {} });
    ensureVolume.mockResolvedValue(undefined);
    removeVolume.mockResolvedValue(undefined);
    stopAndRemove.mockResolvedValue(undefined);
    connectServer.mockResolvedValue({ client: docker } as never);
    createAndStart.mockResolvedValue({ id: "helper-1", hostPort: 0 });
    listApplicationContainers.mockResolvedValue([{ id: "c1", state: "running", labels: {} }]);
  });

  it("refuses a backup when the application's data folders changed since it was taken", async () => {
    selectJob.mockResolvedValue({ ...storedJob, dataPaths: ["/other"] });

    await runApplicationRestore("b1");
    expect(updateBackup).toHaveBeenCalledWith(
      expect.anything(),
      "b1",
      expect.objectContaining({
        restoreState: "failed",
        restoreNote: expect.stringMatching(/folders changed/),
      }),
    );
    expect(connectServer).not.toHaveBeenCalled();
  });

  it("refuses while a deployment is in flight", async () => {
    selectJob.mockResolvedValue(storedJob);
    hasActiveDeployment.mockResolvedValue(true);

    await runApplicationRestore("b1");
    expect(updateBackup).toHaveBeenCalledWith(
      expect.anything(),
      "b1",
      expect.objectContaining({
        restoreState: "failed",
        restoreNote: expect.stringMatching(/deployment is in progress/),
      }),
    );
    expect(connectServer).not.toHaveBeenCalled();
  });

  it("refuses a backup that did not finish", async () => {
    selectJob.mockResolvedValue({ ...storedJob, status: "running" });

    await runApplicationRestore("b1");
    expect(updateBackup).toHaveBeenCalledWith(
      expect.anything(),
      "b1",
      expect.objectContaining({
        restoreState: "failed",
        restoreNote: "Only a finished backup with a stored archive can be restored.",
      }),
    );
  });

  it("stops the container, restores the archive, verifies it and starts it again", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-backup-test-"));
    const archivePath = join(dir, "restore.tar");
    await writeFile(archivePath, "archive bytes");
    try {
      selectJob.mockResolvedValue({ ...storedJob, storagePath: archivePath });
      execCapture.mockImplementation(
        async (_client: unknown, _container: string, command: string[]) => {
          if (command[0] === "sh" && command[1] === "/tmp/manifest.sh") {
            return { code: 0, output: Buffer.from(`${FILE_LINE}\n`) };
          }
          return { code: 0, output: Buffer.alloc(0) };
        },
      );

      await runApplicationRestore("b1");

      expect(updateBackup).toHaveBeenCalledWith(expect.anything(), "b1", {
        restoreState: "running",
        restoreNote: "Restoring…",
      });
      expect(updateBackup).toHaveBeenCalledWith(
        expect.anything(),
        "b1",
        expect.objectContaining({
          restoreState: "succeeded",
          restoreNote: "1 file (5 B) across 1 data folder",
        }),
      );
      expect(stopAndRemove).toHaveBeenCalledWith(docker, "helper-1");
      expect(putArchive).toHaveBeenCalled();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("runApplicationBackupDrill", () => {
  const putArchive = vi.fn(
    async (stream: NodeJS.ReadableStream) =>
      await new Promise<void>((resolve, reject) => {
        stream.on("data", () => undefined);
        stream.on("end", () => resolve());
        stream.on("error", reject);
      }),
  );
  const containers = new Map<string, Record<string, ReturnType<typeof vi.fn>>>();
  /** When set, the recreated containers are exited and these are their logs. */
  let exitText: string | null = null;
  const container = (id: string) => {
    let entry = containers.get(id);
    if (!entry) {
      entry = {
        start: vi.fn(async () => undefined),
        stop: vi.fn(async () => undefined),
        remove: vi.fn(async () => undefined),
        inspect: vi.fn(async () =>
          exitText
            ? { State: { Status: "exited", Running: false, ExitCode: 1, Restarting: false } }
            : { State: { Status: "running", Running: true, ExitCode: 0, Restarting: false } },
        ),
        logs: vi.fn(async () => (exitText ? Buffer.from(exitText) : Buffer.alloc(0))),
        putArchive,
      };
      containers.set(id, entry);
    }
    return entry;
  };
  const docker = {
    getContainer: vi.fn((id: string) => container(id)),
    createContainer: vi.fn(async (config: { name: string }) => ({
      id: `container-${config.name}`,
    })),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    updateBackup.mockResolvedValue(undefined);
    imageExists.mockResolvedValue(true);
    pullImage.mockResolvedValue(undefined);
    inspectVolume.mockResolvedValue({ labels: {} });
    ensureVolume.mockResolvedValue(undefined);
    removeVolume.mockResolvedValue(undefined);
    stopAndRemove.mockResolvedValue(undefined);
    connectServer.mockResolvedValue({ client: docker } as never);
    createAndStart.mockResolvedValue({ id: "helper-1", hostPort: 0 });
    exitText = null;
  });

  it("refuses a backup that did not finish without starting a helper", async () => {
    selectJob.mockResolvedValue({ ...storedJob, status: "running" });

    await expect(runApplicationBackupDrill("b1")).rejects.toThrow(
      "Only a finished backup with a stored archive can be drilled.",
    );
    expect(updateBackup).toHaveBeenCalledWith(
      expect.anything(),
      "b1",
      expect.objectContaining({ drillState: "failed" }),
    );
    expect(connectServer).not.toHaveBeenCalled();
  });

  it("refuses when the application's data folders changed", async () => {
    selectJob.mockResolvedValue({ ...storedJob, dataPaths: ["/other"] });

    await expect(runApplicationBackupDrill("b1")).rejects.toThrow(/folders changed/);
    expect(connectServer).not.toHaveBeenCalled();
  });

  it("restores the stored archive into throwaway volumes and verifies it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-drill-test-"));
    const archivePath = join(dir, "drill.tar");
    await writeFile(archivePath, "archive bytes");
    try {
      selectJob.mockResolvedValue({ ...storedJob, storagePath: archivePath });
      execCapture.mockImplementation(
        async (_client: unknown, _container: string, command: string[]) => {
          if (command.includes("/tmp/manifest.sh")) {
            return { code: 0, output: Buffer.from(`${FILE_LINE}\n`) };
          }
          return { code: 0, output: Buffer.alloc(0) };
        },
      );

      await runApplicationBackupDrill("b1");

      expect(updateBackup).toHaveBeenCalledWith(
        expect.anything(),
        "b1",
        expect.objectContaining({
          drillState: "succeeded",
          drillNote:
            "1 file (5 B) across 1 data folder on this host (containers not recreated: the application has no image)",
          drillServerId: "host",
          drilledAt: expect.any(Date),
        }),
      );
      expect(listApplicationContainers).not.toHaveBeenCalled();
      expect(stopAndRemove).toHaveBeenCalledWith(docker, "helper-1");
      expect(removeVolume).toHaveBeenCalled();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("recreates the application on the restored volumes and removes it after", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-drill-recreate-"));
    const archivePath = join(dir, "drill.tar");
    await writeFile(archivePath, "archive bytes");
    try {
      selectJob.mockResolvedValue({
        ...storedJob,
        storagePath: archivePath,
        dockerImage: "ghcr.io/example/app:latest",
        volumes: null,
      });
      selectEncryptedEnvVars.mockResolvedValue([
        { key: "DATABASE_URL", valueEncrypted: "plain-value", isBuildTime: false },
      ]);
      execCapture.mockImplementation(
        async (_client: unknown, _container: string, command: string[]) => {
          if (command.includes("/tmp/manifest.sh")) {
            return { code: 0, output: Buffer.from(`${FILE_LINE}\n`) };
          }
          return { code: 0, output: Buffer.alloc(0) };
        },
      );

      await runApplicationBackupDrill("b1");

      expect(docker.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          Image: "ghcr.io/example/app:latest",
          Env: expect.arrayContaining(["DATABASE_URL=plain-value"]),
          HostConfig: expect.objectContaining({
            Binds: expect.arrayContaining([expect.stringMatching(/^enerthya-verify-b1-0:/)]),
          }),
        }),
      );
      const recreated = [...containers.entries()].filter(([id]) =>
        id.startsWith("container-enerthya-drill-"),
      );
      expect(recreated).toHaveLength(1);
      expect(recreated[0][1].remove.mock.calls.length).toBe(1);
      expect(updateBackup).toHaveBeenCalledWith(
        expect.anything(),
        "b1",
        expect.objectContaining({
          drillState: "succeeded",
          drillNote: expect.stringContaining("1 container(s) running"),
        }),
      );
      expect(removeVolume).toHaveBeenCalled();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("starts the application on the drill network with the restored databases", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-drill-net-"));
    const archivePath = join(dir, "drill.tar");
    await writeFile(archivePath, "archive bytes");
    try {
      selectJob.mockResolvedValue({
        ...storedJob,
        storagePath: archivePath,
        dockerImage: "ghcr.io/example/app:latest",
        volumes: null,
      });
      execCapture.mockImplementation(
        async (_client: unknown, _container: string, command: string[]) => ({
          code: 0,
          output: Buffer.from(`${FILE_LINE}\n`),
        }),
      );

      await runApplicationBackupDrill("b1");

      expect(drillDatabases).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: "org-1",
          environmentId: "env-1",
          network: "enerthya-drill-b1",
        }),
      );
      expect(docker.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          HostConfig: expect.objectContaining({ NetworkMode: "enerthya-drill-b1" }),
        }),
      );
      expect(updateBackup).toHaveBeenCalledWith(
        expect.anything(),
        "b1",
        expect.objectContaining({
          drillNote: expect.stringContaining("1 database(s) restored from their backups"),
        }),
      );
      expect(removeNetwork).toHaveBeenCalledWith(expect.anything(), "enerthya-drill-b1");
      expect(stopAndRemove).toHaveBeenCalledWith(expect.anything(), "db-container");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("records a container that waits on an external database as not started, not a failure", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-drill-external-"));
    const archivePath = join(dir, "drill.tar");
    await writeFile(archivePath, "archive bytes");
    try {
      selectJob.mockResolvedValue({
        ...storedJob,
        storagePath: archivePath,
        dockerImage: "ghcr.io/example/app:latest",
        volumes: null,
      });
      exitText = "Error: connect ECONNREFUSED 10.0.0.5:5432\n";
      execCapture.mockImplementation(
        async (_client: unknown, _container: string, command: string[]) => ({
          code: 0,
          output: Buffer.from(`${FILE_LINE}\n`),
        }),
      );

      await runApplicationBackupDrill("b1");

      expect(updateBackup).toHaveBeenCalledWith(
        expect.anything(),
        "b1",
        expect.objectContaining({
          drillState: "succeeded",
          drillNote: expect.stringContaining(
            "containers not started: needs an external dependency",
          ),
        }),
      );
      expect(notifyDrillFailure).not.toHaveBeenCalled();
      expect(notifyDrillRecovery).toHaveBeenCalledWith("b1");
      const recreated = [...containers.entries()].filter(([id]) =>
        id.startsWith("container-enerthya-drill-"),
      );
      expect(recreated[0][1].remove.mock.calls.length).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("still fails when the container exits for its own reasons", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-drill-broken-"));
    const archivePath = join(dir, "drill.tar");
    await writeFile(archivePath, "archive bytes");
    try {
      selectJob.mockResolvedValue({
        ...storedJob,
        storagePath: archivePath,
        dockerImage: "ghcr.io/example/app:latest",
        volumes: null,
      });
      exitText = "Error: Cannot find module '/app/dist/index.js'\n";
      execCapture.mockImplementation(
        async (_client: unknown, _container: string, command: string[]) => ({
          code: 0,
          output: Buffer.from(`${FILE_LINE}\n`),
        }),
      );

      await expect(runApplicationBackupDrill("b1")).rejects.toThrow(/exited/);
      expect(updateBackup).toHaveBeenCalledWith(
        expect.anything(),
        "b1",
        expect.objectContaining({ drillState: "failed" }),
      );
      expect(notifyDrillFailure).toHaveBeenCalledWith(
        "b1",
        expect.stringContaining("Cannot find module"),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("runCrossHostApplicationBackupDrill", () => {
  const putArchive = vi.fn(
    async (stream: NodeJS.ReadableStream) =>
      await new Promise<void>((resolve, reject) => {
        stream.on("data", () => undefined);
        stream.on("end", () => resolve());
        stream.on("error", reject);
      }),
  );
  const docker = {
    getContainer: vi.fn(() => ({ stop: vi.fn(), start: vi.fn(), putArchive })),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    updateBackup.mockResolvedValue(undefined);
    selectApplicationServers.mockResolvedValue([]);
    selectCrossHostCandidate.mockResolvedValue(null);
    claimDrill.mockResolvedValue(false);
    notifyDrillFailure.mockResolvedValue(undefined);
    notifyDrillRecovery.mockResolvedValue(undefined);
    imageExists.mockResolvedValue(true);
    pullImage.mockResolvedValue(undefined);
    inspectVolume.mockResolvedValue({ labels: {} });
    ensureVolume.mockResolvedValue(undefined);
    removeVolume.mockResolvedValue(undefined);
    stopAndRemove.mockResolvedValue(undefined);
    connectServer.mockResolvedValue({ client: docker } as never);
    createAndStart.mockResolvedValue({ id: "helper-1", hostPort: 0 });
  });

  it("restores the backup on another server and records where", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-cross-host-drill-"));
    const archivePath = join(dir, "drill.tar");
    await writeFile(archivePath, "archive bytes");
    try {
      selectJob.mockResolvedValue({ ...storedJob, storagePath: archivePath });
      selectCrossHostCandidate.mockResolvedValue({
        id: "b1",
        applicationId: "app-1",
        serverId: "app-1",
      });
      selectApplicationServers.mockResolvedValue([
        { id: "app-1", name: "Grafana host" },
        { id: "app-2", name: "Other host" },
      ] as never);
      claimDrill.mockResolvedValue(true);
      execCapture.mockImplementation(
        async (_client: unknown, _container: string, command: string[]) => {
          if (command.includes("/tmp/manifest.sh")) {
            return { code: 0, output: Buffer.from(`${FILE_LINE}\n`) };
          }
          return { code: 0, output: Buffer.alloc(0) };
        },
      );

      await runCrossHostApplicationBackupDrill();

      expect(claimDrill).toHaveBeenCalledWith(expect.anything(), "b1");
      expect(connectServer).toHaveBeenCalledWith("app-2");
      expect(updateBackup).toHaveBeenCalledWith(
        expect.anything(),
        "b1",
        expect.objectContaining({
          drillState: "succeeded",
          drillServerId: "app-2",
          drillNote: expect.stringContaining("on Other host"),
        }),
      );
      expect(notifyDrillRecovery).toHaveBeenCalledWith("b1");
      expect(notifyDrillFailure).not.toHaveBeenCalled();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("falls back to this host when the application is remote and nothing else exists", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-cross-host-drill-"));
    const archivePath = join(dir, "drill.tar");
    await writeFile(archivePath, "archive bytes");
    try {
      selectJob.mockResolvedValue({ ...storedJob, storagePath: archivePath });
      selectCrossHostCandidate.mockResolvedValue({
        id: "b1",
        applicationId: "app-1",
        serverId: "app-1",
      });
      selectApplicationServers.mockResolvedValue([null] as never);
      claimDrill.mockResolvedValue(true);
      execCapture.mockImplementation(
        async (_client: unknown, _container: string, _command: string[]) => ({
          code: 0,
          output: Buffer.from(`${FILE_LINE}\n`),
        }),
      );

      await runCrossHostApplicationBackupDrill();

      expect(connectServer).toHaveBeenCalledWith(null);
      expect(updateBackup).toHaveBeenCalledWith(
        expect.anything(),
        "b1",
        expect.objectContaining({ drillServerId: "host" }),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("leaves the backup alone when the application only runs on this host", async () => {
    selectCrossHostCandidate.mockResolvedValue({
      id: "b1",
      applicationId: "app-1",
      serverId: null,
    });
    selectApplicationServers.mockResolvedValue([null] as never);

    await runCrossHostApplicationBackupDrill();

    expect(claimDrill).not.toHaveBeenCalled();
    expect(connectServer).not.toHaveBeenCalled();
  });

  it("does not start a drill another worker already holds", async () => {
    selectCrossHostCandidate.mockResolvedValue({
      id: "b1",
      applicationId: "app-1",
      serverId: "app-1",
    });
    selectApplicationServers.mockResolvedValue([{ id: "app-2", name: "Other host" }] as never);
    claimDrill.mockResolvedValue(false);

    await runCrossHostApplicationBackupDrill();

    expect(connectServer).not.toHaveBeenCalled();
    expect(notifyDrillFailure).not.toHaveBeenCalled();
  });
});
