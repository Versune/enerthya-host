import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  compareTableRows,
  describeVerifiedRestore,
  restoreDatabaseName,
  type TableRows,
} from "@enerthya/core/backup-note";
import { decryptBackup, decryptSecret, encryptBackup } from "@enerthya/core/crypto";
import { DATABASE_ENGINES, databaseImage, isManagedEngine } from "@enerthya/core/database-engines";
import {
  connectRuntime,
  execCapture,
  execInContainer,
  type RuntimeConnection,
  stopAndRemove,
} from "@enerthya/core/runtime";
import { deleteObject, getObject, putObject } from "@enerthya/core/s3";
import {
  type BackupJobRow,
  type Database,
  getDb,
  selectBackupJob,
  selectExpiredRestores,
  selectReadyRemoteServers,
  updateBackup,
} from "@enerthya/db";
import tar from "tar-fs";
import { withDatabaseSnapshot } from "./database-snapshot";
import {
  tableRowCounts,
  verifyDump,
  verifyMongoDump,
  verifyMysqlDump,
  verifyRedisDump,
} from "./dump-verification";
import { logger } from "./log";
import {
  mongoCollectionCounts,
  mongoDropDatabase,
  mongoDumpArchive,
  mongoRestoreArchive,
} from "./mongo";
import {
  mysqlCreateDatabase,
  mysqlDropDatabase,
  mysqlEnv,
  mysqlRestoreFile,
  mysqlTableRowCounts,
} from "./mysql";
import { notifyBackupFailure, notifyBackupRecovery } from "./notify";
import { redisGenerateRdb, redisKeyDigest, redisStartThrowaway } from "./redis";
import { connectHost, connectServerById } from "./server-runtime";
import { resolveS3Config } from "./storage-provider";

const BACKUP_DIR = process.env.ENERTHYA_BACKUP_DIR ?? "/data/enerthya/backups";

type Credentials = { username: string; password: string; database: string };

/**
 * Takes ownership of a backup by moving it from `scheduled` to `running`.
 *
 * The check is the `WHERE` clause, so two deliveries of the same job cannot
 * both win: the second update matches nothing. `updateBackup` is
 * unconditional, so it cannot express this claim.
 */
async function claimBackup(db: Database, backupId: string): Promise<boolean> {
  const claimed = await db.$client`
    update "backup"
    set status = 'running', started_at = now()
    where id = ${backupId} and status = 'scheduled'
    returning id
  `;
  return claimed.length > 0;
}

/**
 * Dumps a managed database and then **restores it into a throwaway server**,
 * comparing every table's row count. A dump that was written is not a backup;
 * one that came back row for row is.
 *
 * The row is claimed before any work starts: a duplicate or re-delivered job
 * finds it out of `scheduled`, returns, and cannot overwrite the owner's
 * status or delete the dump it is still writing.
 */
export async function runBackup(backupId: string): Promise<void> {
  const db = getDb();
  const backup = await selectBackupJob(db, backupId);
  if (!backup) return;

  if (!(await claimBackup(db, backupId))) {
    logger.info({ backupId }, "backup is already running or finished; leaving it alone");
    return;
  }

  let runtime: RuntimeConnection | null = null;
  let dumpPath: string | null = null;
  let uploadedObject: {
    config: NonNullable<Awaited<ReturnType<typeof resolveS3Config>>>;
    key: string;
  } | null = null;

  try {
    // On a remote server the dump crosses the SSH connection twice: out of the
    // database to this worker, then back into the verifier on that server.
    runtime = await connectServerById(backup.serverId);

    const credentials = JSON.parse(decryptSecret(backup.credentialsEncrypted)) as Credentials;

    const [source] = await runtime.client.listContainers({
      filters: { label: [`enerthya.database=${backup.databaseId}`] },
    });
    if (!source) throw new Error("The database container is not running.");

    // The rows are counted in the instant the dump is taken from, so an
    // application writing meanwhile cannot make a good copy look broken.
    const { client } = runtime;
    if (!isManagedEngine(backup.engine)) {
      throw new Error(`Backups are not implemented for the ${backup.engine} engine yet.`);
    }
    const engine = backup.engine;
    let dumpOutput: Buffer;
    let sourceRows: TableRows[];
    let contentDigest: string | undefined;
    if (engine === "postgres") {
      const snapshot = await withDatabaseSnapshot(
        client,
        source.Id,
        { user: credentials.username, database: credentials.database },
        async (snapshot) => ({
          sourceRows: snapshot.rows,
          dump: await execCapture(client, source.Id, [
            "pg_dump",
            "-U",
            credentials.username,
            "-Fc",
            `--snapshot=${snapshot.id}`,
            "-d",
            credentials.database,
          ]),
        }),
      );
      if (snapshot.dump.code !== 0) {
        throw new Error(`pg_dump failed: ${snapshot.dump.output.toString().slice(-300)}`);
      }
      dumpOutput = snapshot.dump.output;
      sourceRows = snapshot.sourceRows;
    } else if (engine === "mongodb") {
      sourceRows = await mongoCollectionCounts(
        runtime,
        source.Id,
        credentials.database,
        credentials.username,
        credentials.password,
      );
      dumpOutput = await mongoDumpArchive(
        runtime,
        source.Id,
        credentials.database,
        credentials.username,
        credentials.password,
      );
    } else if (engine === "redis") {
      const snapshot = await redisKeyDigest(runtime, source.Id, credentials.password);
      sourceRows = [{ table: "keys", rows: snapshot.keys }];
      contentDigest = snapshot.digest;
      dumpOutput = await redisGenerateRdb(runtime, source.Id, credentials.password, backupId);
    } else {
      const spec = DATABASE_ENGINES[engine];
      sourceRows = await mysqlTableRowCounts(
        runtime,
        source.Id,
        engine,
        credentials.database,
        credentials.username,
        credentials.password,
      );
      const dumped = await execCapture(
        client,
        source.Id,
        [
          spec.dump,
          "-u",
          credentials.username,
          "--single-transaction",
          "--routines",
          "--triggers",
          "--skip-comments",
          "--no-tablespaces",
          credentials.database,
        ],
        { env: mysqlEnv(credentials.password) },
      );
      if (dumped.code !== 0) {
        throw new Error(`${spec.dump} failed: ${dumped.output.toString().slice(-300)}`);
      }
      dumpOutput = dumped.output;
    }

    await mkdir(BACKUP_DIR, { recursive: true });
    dumpPath = join(BACKUP_DIR, `${backupId}.dump`);
    await writeFile(dumpPath, dumpOutput);

    if (engine === "postgres") {
      await verifyDump(runtime, {
        id: backupId,
        directory: BACKUP_DIR,
        fileName: `${backupId}.dump`,
        image: `postgres:${backup.version}-alpine`,
        expected: sourceRows,
      });
    } else if (engine === "mongodb") {
      await verifyMongoDump(runtime, {
        id: backupId,
        directory: BACKUP_DIR,
        fileName: `${backupId}.dump`,
        image: databaseImage(engine, backup.version),
        database: credentials.database,
        expected: sourceRows,
      });
    } else if (engine === "redis") {
      await verifyRedisDump(runtime, {
        id: backupId,
        directory: BACKUP_DIR,
        fileName: `${backupId}.dump`,
        image: databaseImage(engine, backup.version),
        expected: { keys: sourceRows[0]?.rows ?? 0, digest: contentDigest ?? "" },
      });
    } else {
      await verifyMysqlDump(runtime, {
        id: backupId,
        directory: BACKUP_DIR,
        fileName: `${backupId}.dump`,
        image: databaseImage(engine, backup.version),
        engine,
        expected: sourceRows,
      });
    }

    // Seal the dump after it verified, before it touches disk or the bucket.
    // The row records the hash of the sealed bytes, which is what a restore
    // reads back; older plaintext backups still restore through the fallback.
    const sealed = encryptBackup(dumpOutput);
    const storedChecksum = createHash("sha256").update(sealed).digest("hex");
    await writeFile(dumpPath, sealed);

    // The dump is only worth keeping where losing this host cannot take it.
    // With a bucket configured it is uploaded and the local copy removed;
    // without one it stays here, and the row says so.
    const s3 = await resolveS3Config(db, backup.organizationId);
    let storagePath = dumpPath;
    let destination: "local" | "s3" = "local";
    if (s3) {
      const key = `backups/${backup.databaseId}/${backupId}.dump`;
      await putObject(s3, key, sealed);
      uploadedObject = { config: s3, key };
      storagePath = `s3://${s3.bucket}/${key}`;
      destination = "s3";
      await rm(dumpPath, { force: true }).catch(() => undefined);
      dumpPath = null;
    }

    await updateBackup(db, backupId, {
      status: "succeeded",
      destination,
      storagePath,
      sizeBytes: sealed.length,
      verifiedAt: new Date(),
      tableCounts: sourceRows,
      ...(contentDigest ? { contentDigest } : {}),
      finishedAt: new Date(),
      error: `sha256 ${storedChecksum}; ${describeVerifiedRestore(sourceRows)}`,
    });
    // The database row now owns the remote object. Do not delete it if a
    // later notification fails.
    uploadedObject = null;
    await notifyBackupRecovery(backup.databaseId);
  } catch (error) {
    // A dump that could not be restored is not a backup; do not keep it.
    if (dumpPath) await rm(dumpPath, { force: true }).catch(() => undefined);
    if (uploadedObject) {
      await deleteObject(uploadedObject.config, uploadedObject.key).catch((cleanupError: unknown) =>
        logger.warn(
          {
            backupId,
            err: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
          },
          "could not remove an uncommitted remote backup",
        ),
      );
    }
    const message = error instanceof Error ? error.message : "The backup failed.";
    await updateBackup(db, backupId, {
      status: "failed",
      finishedAt: new Date(),
      error: message,
    });
    await notifyBackupFailure(backupId, message);
    throw error;
  }
}

/**
 * Restores one verified backup into a database beside the managed one, on the
 * same server, so the operator can open it with the credentials they already
 * have. The target name is derived from the backup id: restoring twice reuses
 * it instead of stacking copies.
 *
 * Verification compares against the counts recorded when the dump was taken —
 * the source has moved on by now — and the row keeps the target and the note.
 */
export async function runRestore(backupId: string): Promise<void> {
  const db = getDb();
  const backup = await selectBackupJob(db, backupId);
  if (!backup) return;

  const target = restoreDatabaseName(backupId);

  if (backup.status !== "succeeded" || !backup.storagePath) {
    await updateBackup(db, backupId, {
      restoreState: "failed",
      restoreNote: "Only a finished backup with a stored dump can be restored.",
      restoredAt: new Date(),
    });
    return;
  }

  await updateBackup(db, backupId, { restoreState: "running", restoreNote: "Restoring…" });

  let runtime: RuntimeConnection | null = null;
  let localPath: string | null = null;

  try {
    runtime = await connectServerById(backup.serverId);

    const credentials = JSON.parse(decryptSecret(backup.credentialsEncrypted)) as Credentials;

    const [source] = await runtime.client.listContainers({
      filters: { label: [`enerthya.database=${backup.databaseId}`] },
    });
    if (!source) throw new Error("The database container is not running.");

    const dump = await readStoredDump(
      backup.storagePath,
      backup.destination,
      backup.organizationId,
    );
    await mkdir(BACKUP_DIR, { recursive: true });
    const fileName = `restore-${backupId}.dump`;
    localPath = join(BACKUP_DIR, fileName);
    await writeFile(localPath, dump);

    const archive = tar.pack(BACKUP_DIR, { entries: [fileName] });
    await runtime.client.getContainer(source.Id).putArchive(archive, { path: "/tmp" });
    const remote = `/tmp/${fileName}`;

    if (!isManagedEngine(backup.engine)) {
      throw new Error(`Restores are not implemented for the ${backup.engine} engine yet.`);
    }
    const engine = backup.engine;
    let restoredRows: TableRows[];
    if (engine === "redis") {
      const restorePassword = randomBytes(18).toString("hex");
      const restoreLabel = backupId;
      const restoreContainer = await redisStartThrowaway(runtime, {
        containerName: `enerthya-restore-${backupId.slice(0, 8)}`,
        image: databaseImage("redis", backup.version),
        labelKey: "enerthya.restore",
        labelValue: restoreLabel,
        directory: BACKUP_DIR,
        fileName,
        password: restorePassword,
      });
      const restored = await redisKeyDigest(runtime, restoreContainer, restorePassword);
      if (backup.contentDigest && restored.digest !== backup.contentDigest) {
        throw new Error(
          `Restore comparison failed: the restored keys do not match the dump digest (${restored.digest.slice(0, 12)} vs ${backup.contentDigest.slice(0, 12)}).`,
        );
      }
      restoredRows = [{ table: "keys", rows: restored.keys }];
    } else if (engine === "mongodb") {
      await mongoDropDatabase(
        runtime,
        source.Id,
        target,
        credentials.username,
        credentials.password,
      );
      await mongoRestoreArchive(runtime, source.Id, {
        archivePath: remote,
        fromDb: credentials.database,
        toDb: target,
        username: credentials.username,
        password: credentials.password,
      });
      restoredRows = await mongoCollectionCounts(
        runtime,
        source.Id,
        target,
        credentials.username,
        credentials.password,
      );
    } else if (engine === "postgres") {
      await execInContainer(runtime.client, source.Id, [
        "dropdb",
        "-U",
        credentials.username,
        "--if-exists",
        target,
      ]);
      const created = await execInContainer(runtime.client, source.Id, [
        "createdb",
        "-U",
        credentials.username,
        target,
      ]);
      if (created !== 0) {
        throw new Error("The database server refused to create the restore database.");
      }

      const restored = await execCapture(runtime.client, source.Id, [
        "pg_restore",
        "-U",
        credentials.username,
        "-d",
        target,
        "--no-owner",
        "--no-acl",
        remote,
      ]);
      if (restored.code !== 0) {
        throw new Error(`pg_restore failed: ${restored.output.toString().slice(-300)}`);
      }

      restoredRows = await tableRowCounts(runtime, source.Id, target, credentials.username);
    } else {
      await mysqlCreateDatabase(
        runtime,
        source.Id,
        engine,
        target,
        credentials.username,
        credentials.password,
      );
      await mysqlRestoreFile(
        runtime,
        source.Id,
        engine,
        target,
        credentials.username,
        credentials.password,
        remote,
      );
      restoredRows = await mysqlTableRowCounts(
        runtime,
        source.Id,
        engine,
        target,
        credentials.username,
        credentials.password,
      );
    }
    if (backup.tableCounts) {
      const mismatch = compareTableRows(backup.tableCounts, restoredRows);
      if (mismatch) throw new Error(`Restore comparison failed: ${mismatch}`);
    }

    await updateBackup(db, backupId, {
      restoreState: "succeeded",
      restoredDatabase: target,
      restoredAt: new Date(),
      restoreNote: backup.tableCounts
        ? describeVerifiedRestore(backup.tableCounts)
        : `${describeVerifiedRestore(restoredRows)} (this backup has no recorded counts)`,
    });
  } catch (error) {
    await updateBackup(db, backupId, {
      restoreState: "failed",
      restoredDatabase: target,
      restoredAt: new Date(),
      restoreNote: error instanceof Error ? error.message : "The restore failed.",
    });
    throw error;
  } finally {
    if (localPath) await rm(localPath, { force: true }).catch(() => undefined);
  }
}

/** The dump, from the directory this worker writes or from the bucket it uploaded to. */
export async function readStoredDump(
  storagePath: string,
  destination: BackupJobRow["destination"],
  organizationId: string,
): Promise<Buffer> {
  if (destination === "local") return decryptBackup(await readFile(storagePath));

  const config = await resolveS3Config(getDb(), organizationId);
  if (!config) {
    throw new Error(
      "This backup lives in a bucket, and this host has no bucket credentials to read it back.",
    );
  }
  const key = storagePath.startsWith(`s3://${config.bucket}/`)
    ? storagePath.slice(`s3://${config.bucket}/`.length)
    : storagePath.replace(/^s3:\/\/[^/]+\//, "");
  return decryptBackup(await getObject(config, key));
}

/** How long a restore database stays before the sweep drops it. */
export const RESTORE_TTL_HOURS = Number(process.env.ENERTHYA_RESTORE_TTL_HOURS ?? 168);

/**
 * Drops the database a restore created. Idempotent: a container that is gone
 * already took the database with it, and a backup that never restored is left
 * alone so an accidental click cannot point at the managed database.
 */
export async function dropRestore(backupId: string): Promise<void> {
  const db = getDb();
  const backup = await selectBackupJob(db, backupId);
  if (!backup) return;
  if (backup.restoreState !== "succeeded" && backup.restoreState !== "dropping") return;

  const target = backup.restoredDatabase ?? restoreDatabaseName(backupId);

  const runtime = await connectServerById(backup.serverId);

  const credentials = JSON.parse(decryptSecret(backup.credentialsEncrypted)) as Credentials;
  if (!isManagedEngine(backup.engine)) {
    throw new Error(`Restores are not implemented for the ${backup.engine} engine yet.`);
  }
  if (backup.engine === "redis") {
    const containers = await runtime.client.listContainers({
      all: true,
      filters: { label: [`enerthya.restore=${backupId}`] },
    });
    for (const container of containers) {
      await stopAndRemove(runtime.client, container.Id);
    }
    await updateBackup(db, backupId, {
      restoreState: "dropped",
      restoreNote: `Dropped ${target}.`,
    });
    return;
  }
  const [source] = await runtime.client.listContainers({
    filters: { label: [`enerthya.database=${backup.databaseId}`] },
  });
  if (!source) {
    await updateBackup(db, backupId, {
      restoreState: "dropped",
      restoreNote: "The database server is gone; nothing was left to drop.",
    });
    return;
  }

  if (backup.engine === "postgres") {
    const code = await execInContainer(runtime.client, source.Id, [
      "dropdb",
      "-U",
      credentials.username,
      "--if-exists",
      target,
    ]);
    if (code !== 0) throw new Error("The database server refused to drop the restore database.");
  } else if (backup.engine === "mongodb") {
    await mongoDropDatabase(runtime, source.Id, target, credentials.username, credentials.password);
  } else {
    await mysqlDropDatabase(
      runtime,
      source.Id,
      backup.engine,
      target,
      credentials.username,
      credentials.password,
    );
  }

  await updateBackup(db, backupId, {
    restoreState: "dropped",
    restoreNote: `Dropped ${target}.`,
  });
}

/** Restore databases past the TTL; the worker queues a drop for each. */
export async function expireRestores(now = new Date(), db: Database = getDb()): Promise<string[]> {
  const cutoff = new Date(now.getTime() - RESTORE_TTL_HOURS * 3_600_000);
  const rows = await selectExpiredRestores(db, cutoff);
  return rows.map((row) => row.id);
}

/**
 * Removes verification servers left behind by a backup process that died
 * before its `finally` ran. Each one can hold a customer dump and nothing else
 * will ever collect it, so the worker sweeps them once at startup before new
 * backups begin. Returns how many containers were removed.
 */
export async function sweepVerificationContainers(): Promise<number> {
  let removed = 0;
  let local: RuntimeConnection | null = null;
  try {
    local = await connectRuntime();
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : String(error) },
      "could not check for leftover verification containers",
    );
  }
  if (local) removed += await removeVerifiers(local);

  // A database on another server is verified there, so its leftovers are there too.
  const remotes = await selectReadyRemoteServers(getDb()).catch(() => []);
  for (const server of remotes) {
    try {
      removed += await removeVerifiers(await connectHost(server));
    } catch (error) {
      logger.warn(
        { serverId: server.id, err: error instanceof Error ? error.message : String(error) },
        "could not check a server for leftover verification containers",
      );
    }
  }
  return removed;
}

/** One host's share of the sweep. */
async function removeVerifiers(runtime: RuntimeConnection): Promise<number> {
  const containers = await runtime.client
    .listContainers({ all: true, filters: { label: ["enerthya.verification"] } })
    .catch((error: unknown) => {
      logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "could not list leftover verification containers",
      );
      return [];
    });

  const removed: string[] = [];
  for (const container of containers) {
    try {
      // No graceful stop: an orphan has no data worth flushing, only a dump
      // that must not stay on disk.
      await runtime.client.getContainer(container.Id).remove({ force: true });
      removed.push(container.Id);
    } catch (error) {
      logger.warn(
        {
          containerId: container.Id,
          err: error instanceof Error ? error.message : String(error),
        },
        "could not remove an orphaned verification container",
      );
    }
  }
  if (removed.length > 0) {
    logger.warn(
      { count: removed.length, containerIds: removed },
      "removed orphaned backup verifiers",
    );
  }

  // Verification containers mount throwaway volumes; a worker that died
  // before its finally ran leaves those behind with a copy of the data.
  const volumes = await runtime.client
    .listVolumes({ filters: { label: ["enerthya.verification"] } })
    .catch(() => null);
  for (const volume of volumes?.Volumes ?? []) {
    if (!volume.Name) continue;
    try {
      await runtime.client.getVolume(volume.Name).remove();
    } catch (error) {
      logger.warn(
        {
          volume: volume.Name,
          err: error instanceof Error ? error.message : String(error),
        },
        "could not remove an orphaned verification volume",
      );
    }
  }
  return removed.length;
}
