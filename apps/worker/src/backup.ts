import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  compareTableRows,
  describeVerifiedRestore,
  restoreDatabaseName,
  type TableRows,
} from "@enerthya/core/backup-note";
import { decryptSecret } from "@enerthya/core/crypto";
import {
  connectRuntime,
  createAndStart,
  execCapture,
  execInContainer,
  type RuntimeConnection,
  stopAndRemove,
} from "@enerthya/core/runtime";
import { getObject, putObject, s3ConfigFromEnv } from "@enerthya/core/s3";
import {
  type BackupJobRow,
  type Database,
  getDb,
  selectBackupJob,
  selectExpiredRestores,
  updateBackup,
} from "@enerthya/db";
import tar from "tar-fs";
import { logger } from "./log";

const BACKUP_DIR = process.env.ENERTHYA_BACKUP_DIR ?? "/data/enerthya/backups";
const READY_TIMEOUT_MS = 90_000;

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

async function waitReady(runtime: RuntimeConnection, containerId: string): Promise<void> {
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
  throw new Error("The verification server did not accept connections within 90s.");
}

/**
 * Row counts per table, in one round trip. A table count alone cannot see an
 * empty copy that kept the schema; comparing the rows can. The `query_to_xml`
 * trick runs one `count(*)` per table inside a single statement, so the panel
 * pays one exec per side instead of one per table.
 */
async function tableRowCounts(
  runtime: RuntimeConnection,
  containerId: string,
  database: string,
  user: string,
): Promise<TableRows[]> {
  const query = [
    "select table_name,",
    "(xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint as rows",
    "from information_schema.tables",
    "where table_schema = 'public' and table_type = 'BASE TABLE'",
    "order by table_name",
  ].join(" ");

  const { code, output } = await execCapture(runtime.client, containerId, [
    "psql",
    "-U",
    user,
    "-d",
    database,
    "-tA",
    "-F",
    "\t",
    "-c",
    query,
  ]);
  if (code !== 0) throw new Error(`Counting rows failed: ${output.toString().slice(0, 300)}`);

  return output
    .toString()
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [table, rows] = line.split("\t");
      return { table: table ?? line, rows: Number.parseInt(rows ?? "0", 10) || 0 };
    });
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
  let verificationId: string | null = null;
  let dumpPath: string | null = null;

  try {
    runtime = await connectRuntime().catch(() => null);
    if (!runtime) throw new Error("No container runtime answered.");

    const credentials = JSON.parse(decryptSecret(backup.credentialsEncrypted)) as Credentials;

    const [source] = await runtime.client.listContainers({
      filters: { label: [`enerthya.database=${backup.databaseId}`] },
    });
    if (!source) throw new Error("The database container is not running.");

    const dump = await execCapture(runtime.client, source.Id, [
      "pg_dump",
      "-U",
      credentials.username,
      "-Fc",
      "-d",
      credentials.database,
    ]);
    if (dump.code !== 0) {
      throw new Error(`pg_dump failed: ${dump.output.toString().slice(-300)}`);
    }

    const checksum = createHash("sha256").update(dump.output).digest("hex");
    await mkdir(BACKUP_DIR, { recursive: true });
    dumpPath = join(BACKUP_DIR, `${backupId}.dump`);
    await writeFile(dumpPath, dump.output);

    const sourceRows = await tableRowCounts(
      runtime,
      source.Id,
      credentials.database,
      credentials.username,
    );

    // A second server, nothing mounted, no published port: if the dump is
    // broken this is where it shows.
    const verification = await createAndStart(runtime.client, {
      name: `enerthya-verify-${backupId.slice(0, 8)}`,
      image: `postgres:${backup.version}-alpine`,
      containerPort: 5432,
      // No host port, no restart policy, a per-run password: if the worker
      // dies mid-backup this container must not survive with a customer dump.
      publishPort: false,
      restartPolicy: "no",
      memoryMb: 1024,
      nanoCpus: 1_000_000_000,
      pidsLimit: 512,
      labels: { "enerthya.managed": "true", "enerthya.verification": backupId },
      env: [`POSTGRES_PASSWORD=${randomBytes(24).toString("hex")}`, "POSTGRES_DB=postgres"],
    });
    verificationId = verification.id;
    await waitReady(runtime, verification.id);

    const archive = tar.pack(BACKUP_DIR, {
      entries: [`${backupId}.dump`],
    });
    await runtime.client.getContainer(verification.id).putArchive(archive, { path: "/tmp" });

    const remote = `/tmp/${backupId}.dump`;
    const created = await execInContainer(runtime.client, verification.id, [
      "createdb",
      "-U",
      "postgres",
      "verify",
    ]);
    if (created !== 0) throw new Error("The verification server refused to create a database.");

    const restored = await execCapture(runtime.client, verification.id, [
      "pg_restore",
      "-U",
      "postgres",
      "-d",
      "verify",
      "--no-owner",
      "--no-acl",
      remote,
    ]);
    if (restored.code !== 0) {
      throw new Error(`pg_restore failed: ${restored.output.toString().slice(-300)}`);
    }

    const restoredRows = await tableRowCounts(runtime, verification.id, "verify", "postgres");
    const mismatch = compareTableRows(sourceRows, restoredRows);
    if (mismatch) throw new Error(`Restore verification failed: ${mismatch}`);

    // The dump is only worth keeping where losing this host cannot take it.
    // With a bucket configured it is uploaded and the local copy removed;
    // without one it stays here, and the row says so.
    const s3 = s3ConfigFromEnv();
    let storagePath = dumpPath;
    let destination: "local" | "s3" = "local";
    if (s3) {
      const key = `backups/${backup.databaseId}/${backupId}.dump`;
      await putObject(s3, key, dump.output);
      storagePath = `s3://${s3.bucket}/${key}`;
      destination = "s3";
      await rm(dumpPath, { force: true }).catch(() => undefined);
      dumpPath = null;
    }

    await updateBackup(db, backupId, {
      status: "succeeded",
      destination,
      storagePath,
      sizeBytes: dump.output.length,
      verifiedAt: new Date(),
      tableCounts: sourceRows,
      finishedAt: new Date(),
      error: `sha256 ${checksum}; ${describeVerifiedRestore(sourceRows)}`,
    });
  } catch (error) {
    // A dump that could not be restored is not a backup; do not keep it.
    if (dumpPath) await rm(dumpPath, { force: true }).catch(() => undefined);
    await updateBackup(db, backupId, {
      status: "failed",
      finishedAt: new Date(),
      error: error instanceof Error ? error.message : "The backup failed.",
    });
    throw error;
  } finally {
    if (runtime && verificationId) {
      await stopAndRemove(runtime.client, verificationId).catch(() => undefined);
    }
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
    runtime = await connectRuntime();
    if (!runtime) throw new Error("No container runtime answered.");

    const credentials = JSON.parse(decryptSecret(backup.credentialsEncrypted)) as Credentials;

    const [source] = await runtime.client.listContainers({
      filters: { label: [`enerthya.database=${backup.databaseId}`] },
    });
    if (!source) throw new Error("The database container is not running.");

    const dump = await readStoredDump(backup.storagePath, backup.destination);
    await mkdir(BACKUP_DIR, { recursive: true });
    const fileName = `restore-${backupId}.dump`;
    localPath = join(BACKUP_DIR, fileName);
    await writeFile(localPath, dump);

    const archive = tar.pack(BACKUP_DIR, { entries: [fileName] });
    await runtime.client.getContainer(source.Id).putArchive(archive, { path: "/tmp" });
    const remote = `/tmp/${fileName}`;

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
    if (created !== 0)
      throw new Error("The database server refused to create the restore database.");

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

    const restoredRows = await tableRowCounts(runtime, source.Id, target, credentials.username);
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
async function readStoredDump(
  storagePath: string,
  destination: BackupJobRow["destination"],
): Promise<Buffer> {
  if (destination === "local") return readFile(storagePath);

  const config = s3ConfigFromEnv();
  if (!config) {
    throw new Error(
      "This backup lives in a bucket, and this host has no bucket credentials to read it back.",
    );
  }
  const key = storagePath.startsWith(`s3://${config.bucket}/`)
    ? storagePath.slice(`s3://${config.bucket}/`.length)
    : storagePath.replace(/^s3:\/\/[^/]+\//, "");
  return getObject(config, key);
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

  const runtime = await connectRuntime();
  if (!runtime) throw new Error("No container runtime answered.");

  const credentials = JSON.parse(decryptSecret(backup.credentialsEncrypted)) as Credentials;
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

  const code = await execInContainer(runtime.client, source.Id, [
    "dropdb",
    "-U",
    credentials.username,
    "--if-exists",
    target,
  ]);
  if (code !== 0) throw new Error("The database server refused to drop the restore database.");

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
  let runtime: RuntimeConnection | null = null;
  try {
    runtime = await connectRuntime();
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : String(error) },
      "could not check for leftover verification containers",
    );
    return 0;
  }
  if (!runtime) return 0;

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
  return removed.length;
}
