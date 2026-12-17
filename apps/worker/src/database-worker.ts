import { rm } from "node:fs/promises";
import { decryptSecret } from "@enerthya/core/crypto";
import { type DatabaseCredentials, databaseContainerName } from "@enerthya/core/database-address";
import {
  DATABASE_ENGINES,
  databaseCommand,
  databaseEnv,
  databaseImage,
  isManagedEngine,
} from "@enerthya/core/database-engines";
import { DATABASE_QUEUE, type DatabaseJob, redisConnection } from "@enerthya/core/queue";
import {
  createAndStart,
  ensureVolume,
  execInContainer,
  type RuntimeConnection,
  removeVolume,
  stopAndRemove,
} from "@enerthya/core/runtime";
import { deleteObject } from "@enerthya/core/s3";
import {
  deleteManagedDatabase,
  getDb,
  selectDatabaseBackupFiles,
  selectManagedDatabaseForWorker,
  updateManagedDatabase,
} from "@enerthya/db";
import { Worker } from "bullmq";
import { dropRestore, runBackup, runRestore } from "./backup";
import { attachEnvironment } from "./environment-network";
import { logger } from "./log";
import { waitForMongo } from "./mongo";
import { waitForRedis } from "./redis";
import { connectServerById } from "./server-runtime";
import { resolveS3Config } from "./storage-provider";

const READY_TIMEOUT_MS = 90_000;

/** Polls `pg_isready` until the server accepts connections. */
async function waitForPostgres(runtime: RuntimeConnection, containerId: string): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const code = await execInContainer(runtime.client, containerId, [
      "pg_isready",
      "-U",
      "postgres",
    ]).catch(() => 1);
    if (code === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("Postgres did not accept connections within 90s.");
}

/** Polls `mysqladmin ping` until MySQL or MariaDB accepts connections. */
async function waitForMysql(
  runtime: RuntimeConnection,
  containerId: string,
  admin: string,
  username: string,
  password: string,
): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const code = await execInContainer(runtime.client, containerId, [
      admin,
      "ping",
      "-h",
      "127.0.0.1",
      "-u",
      username,
      `--password=${password}`,
      "--silent",
    ]).catch(() => 1);
    if (code === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("MySQL did not accept connections within 90s.");
}

export async function provisionDatabase(databaseId: string): Promise<void> {
  const db = getDb();
  const row = await selectManagedDatabaseForWorker(db, databaseId);
  if (!row) return;

  if (!isManagedEngine(row.engine)) {
    await updateManagedDatabase(db, databaseId, { status: "failed" });
    throw new Error(`The ${row.engine} engine is not implemented yet.`);
  }
  const spec = DATABASE_ENGINES[row.engine];

  // The database lives on the server it was created for; null is this machine.
  const runtime = await connectServerById(row.serverId);

  const credentials = JSON.parse(decryptSecret(row.credentialsEncrypted)) as DatabaseCredentials;

  try {
    await ensureVolume(runtime.client, row.volumeName);

    const started = await createAndStart(runtime.client, {
      name: databaseContainerName(databaseId),
      image: databaseImage(row.engine, row.version),
      containerPort: spec.port,
      memoryMb: 1024,
      nanoCpus: 1_000_000_000,
      pidsLimit: 512,
      labels: {
        "enerthya.managed": "true",
        "enerthya.database": databaseId,
      },
      env: databaseEnv(row.engine, credentials),
      command: databaseCommand(row.engine, credentials.password),
      volumes: [{ source: row.volumeName, target: spec.dataDir }],
    });

    if (row.engine === "postgres") {
      await waitForPostgres(runtime, started.id);
    } else if (row.engine === "mysql" || row.engine === "mariadb") {
      await waitForMysql(
        runtime,
        started.id,
        spec.admin,
        credentials.username,
        credentials.password,
      );
    } else if (row.engine === "mongodb") {
      await waitForMongo(runtime, started.id, credentials.username, credentials.password);
    } else {
      await waitForRedis(runtime, started.id, credentials.password);
    }
    // Applications already running in the environment can reach it right away.
    // A failure here is not a failed database: the periodic check tries again.
    await attachEnvironment(runtime.client, row.environmentId, [databaseId]).catch(
      (error: unknown) =>
        logger.warn(
          { databaseId, error: error instanceof Error ? error.message : String(error) },
          "could not connect the environment to its new database",
        ),
    );
    await updateManagedDatabase(db, databaseId, { status: "running", port: started.hostPort });
  } catch (error) {
    await updateManagedDatabase(db, databaseId, { status: "failed" });
    throw error;
  }
}

export async function deprovisionDatabase(
  databaseId: string,
  organizationId: string,
): Promise<void> {
  const db = getDb();
  const row = await selectManagedDatabaseForWorker(db, databaseId);
  if (!row) return;

  // Without a runtime the container may still be running, so keep the row:
  // it is what a retried removal reads to find the container and its volume.
  const runtime = await connectServerById(row.serverId);

  const containers = await runtime.client.listContainers({
    all: true,
    filters: { label: [`enerthya.database=${databaseId}`] },
  });
  for (const container of containers) await stopAndRemove(runtime.client, container.Id);
  await removeVolume(runtime.client, row.volumeName);

  // The database row cascades its backup rows, so the dumps must be deleted
  // first or they stay in the bucket and under /data forever. Both paths are
  // checked against the configured roots: a tampered row cannot delete outside
  // them.
  const backupDir = process.env.ENERTHYA_BACKUP_DIR ?? "/data/enerthya/backups";
  const s3 = await resolveS3Config(db, organizationId);
  for (const backup of await selectDatabaseBackupFiles(db, databaseId)) {
    if (backup.storagePath?.startsWith("s3://")) {
      if (!s3) continue;
      const prefix = `s3://${s3.bucket}/`;
      if (!backup.storagePath.startsWith(prefix)) continue;
      await deleteObject(s3, backup.storagePath.slice(prefix.length));
    } else if (backup.storagePath) {
      if (!backup.storagePath.startsWith(`${backupDir}/`)) continue;
      await rm(backup.storagePath, { force: true });
    }
  }

  // Only now is the data store and its dumps actually gone. Removing an
  // already-missing row keeps a retried job idempotent.
  await deleteManagedDatabase(db, organizationId, databaseId);
}

export function startDatabaseWorker(redisUrl: string): Worker {
  return new Worker(
    DATABASE_QUEUE,
    async (job) => {
      const data = job.data as DatabaseJob;
      if (data.action === "backup") await runBackup(data.backupId);
      else if (data.action === "restore") await runRestore(data.backupId);
      else if (data.action === "drop-restore") await dropRestore(data.backupId);
      else if (data.action === "provision") await provisionDatabase(data.databaseId);
      else await deprovisionDatabase(data.databaseId, data.organizationId);
    },
    {
      connection: { ...redisConnection(redisUrl), maxRetriesPerRequest: null },
      concurrency: 1,
    },
  );
}
