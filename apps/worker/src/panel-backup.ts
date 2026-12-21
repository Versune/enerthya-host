import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeVerifiedRestore } from "@enerthya/core/backup-note";
import {
  encryptionKeyFingerprint,
  isPanelBackupDue,
  PANEL_BACKUP_EXCLUDED,
  PANEL_BACKUPS_KEPT,
  panelBackupFileName,
} from "@enerthya/core/panel-backup";
import { connectRuntime, execCapture, type RuntimeConnection } from "@enerthya/core/runtime";
import { deleteObject, getObject, putObject, s3ConfigFromEnv } from "@enerthya/core/s3";
import {
  type ChannelListener,
  claimPanelBackup,
  claimPanelBackupDrill,
  deletePanelBackup,
  failInterruptedPanelBackups,
  finishPanelBackup,
  finishPanelBackupDrill,
  getDb,
  listenToChannel,
  type PanelBackup,
  requestPanelBackup,
  selectExpiredPanelBackups,
  selectPanelBackupNeedingDrill,
  selectPanelBackups,
  selectScheduledPanelBackup,
  withAdvisoryLock,
} from "@enerthya/db";
import { withDatabaseSnapshot } from "./database-snapshot";
import { verifyDump } from "./dump-verification";
import { logger } from "./log";
import {
  notifyPanelBackupDrillFailure,
  notifyPanelBackupDrillRecovery,
  notifyPanelBackupFailure,
  notifyPanelBackupRecovery,
} from "./notify";

const CHECK_MS = 5 * 60_000;
const INTERRUPTED_MS = 30 * 60_000;
const FAILURES_KEPT_MS = 14 * 24 * 3_600_000;
/** A copy is not drilled while it is new: the point is the copy months later. */
const DRILL_MIN_AGE_MS = 24 * 3_600_000;

/**
 * The container behind DATABASE_URL, found by the loopback port it publishes.
 * The dump runs inside it, so its `pg_dump` always matches the server.
 */
async function findPanelDatabase(runtime: RuntimeConnection, url: URL) {
  const port = Number(url.port || 5432);
  if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    const containers = await runtime.client.listContainers();
    const container = containers.find((entry) =>
      entry.Ports?.some((published) => published.PublicPort === port),
    );
    if (container) return container;
  }
  throw new Error(
    "The panel's database does not run in a container on this host. Back it up where it runs.",
  );
}

/** Copies the panel's own database and proves that the copy restores. */
async function copyPanel(id: string, directory: string): Promise<void> {
  const db = getDb();
  const key = process.env.ENCRYPTION_KEY ?? "";
  const fingerprint = encryptionKeyFingerprint(key);
  const claimed = await claimPanelBackup(db, id, {
    keyFingerprint: fingerprint,
    version: process.env.ENERTHYA_VERSION || null,
  });
  if (!claimed) return;

  const fileName = `${id}.dump`;
  const path = join(directory, fileName);
  try {
    const runtime = await connectRuntime();
    if (!runtime) throw new Error("No container runtime answered.");
    const url = new URL(process.env.DATABASE_URL ?? "");
    const user = decodeURIComponent(url.username);
    const database = decodeURIComponent(url.pathname.slice(1));
    const source = await findPanelDatabase(runtime, url);

    const { dump, expected } = await withDatabaseSnapshot(
      runtime.client,
      source.Id,
      { user, database },
      async (snapshot) => ({
        expected: snapshot.rows.map((entry) =>
          (PANEL_BACKUP_EXCLUDED as readonly string[]).includes(entry.table)
            ? { ...entry, rows: 0 }
            : entry,
        ),
        dump: await execCapture(runtime.client, source.Id, [
          ...["pg_dump", "-U", user, "-Fc", `--snapshot=${snapshot.id}`],
          ...PANEL_BACKUP_EXCLUDED.map((table) => `--exclude-table-data=public.${table}`),
          ...["-d", database],
        ]),
      }),
    );
    if (dump.code !== 0) throw new Error(`pg_dump failed: ${dump.output.toString().slice(-300)}`);

    await mkdir(directory, { recursive: true });
    await writeFile(path, dump.output);
    await verifyDump(runtime, { id, directory, fileName, image: source.Image, expected });

    const s3 = s3ConfigFromEnv();
    let storagePath = path;
    if (s3) {
      const object = `panel-backups/${panelBackupFileName(new Date(), fingerprint)}`;
      await putObject(s3, object, dump.output);
      storagePath = `s3://${s3.bucket}/${object}`;
      await rm(path, { force: true });
    }
    await finishPanelBackup(db, id, {
      status: "succeeded",
      destination: s3 ? "s3" : "local",
      storagePath,
      sizeBytes: dump.output.length,
      checksum: createHash("sha256").update(dump.output).digest("hex"),
      verifiedAt: new Date(),
      sourceImage: source.Image,
      tableCounts: expected,
      note: describeVerifiedRestore(expected),
    });
    logger.info({ backupId: id, destination: s3 ? "s3" : "local" }, "panel backup verified");
    await notifyPanelBackupRecovery();
  } catch (error) {
    await rm(path, { force: true }).catch(() => undefined);
    const message = error instanceof Error ? error.message : String(error);
    await finishPanelBackup(db, id, { status: "failed", error: message });
    logger.error({ backupId: id, error: message }, "panel backup failed");
    await notifyPanelBackupFailure(id, message);
  }
}

async function removeCopy(backup: PanelBackup, directory: string): Promise<void> {
  if (backup.storagePath?.startsWith("s3://")) {
    const s3 = s3ConfigFromEnv();
    const prefix = s3 ? `s3://${s3.bucket}/` : null;
    if (!s3 || !prefix || !backup.storagePath.startsWith(prefix)) {
      throw new Error("The bucket that holds this copy is not configured.");
    }
    await deleteObject(s3, backup.storagePath.slice(prefix.length));
  } else if (backup.storagePath) {
    // The name comes from the id, never from the stored path.
    await rm(join(directory, `${backup.id}.dump`), { force: true });
  }
}

/** Makes the copy that was asked for or is due, then drops the old ones. */
export async function runPanelBackups(directory: string, now = new Date()): Promise<void> {
  const db = getDb();
  // One copy at a time across every worker.
  await withAdvisoryLock(db, "panel-backup", async () => {
    const interrupted = await failInterruptedPanelBackups(
      db,
      new Date(now.getTime() - INTERRUPTED_MS),
    );
    for (const backup of interrupted) {
      await notifyPanelBackupFailure(backup.id, "Interrupted before the backup finished.");
    }
    const [newest] = await selectPanelBackups(db, 1);
    if (isPanelBackupDue(newest ?? null, now)) await requestPanelBackup(db, randomUUID());

    const next = await selectScheduledPanelBackup(db);
    if (!next) return;
    await copyPanel(next.id, directory);

    const expired = await selectExpiredPanelBackups(
      db,
      PANEL_BACKUPS_KEPT,
      new Date(now.getTime() - FAILURES_KEPT_MS),
    );
    for (const backup of expired) {
      try {
        await removeCopy(backup, directory);
        await deletePanelBackup(db, backup.id);
      } catch (error) {
        logger.warn(
          { backupId: backup.id, error: error instanceof Error ? error.message : String(error) },
          "could not remove an old panel backup",
        );
      }
    }
  });
}

/**
 * Restores the oldest off-site copy that has not been drilled, into a throwaway
 * server, and compares every table with the counts taken when the copy was made.
 * This is what proves the copy in the bucket is still the database it was made
 * from: the host has moved on, and only the stored counts can be compared.
 */
export async function runPanelBackupDrill(now = new Date()): Promise<void> {
  const db = getDb();
  // A drill is a restore, not a copy: it must not hold the backup lock, or a
  // long restore would delay the backup that is due.
  await withAdvisoryLock(db, "panel-backup-drill", async () => {
    const backup = await selectPanelBackupNeedingDrill(db);
    if (!backup) return;
    if (backup.createdAt.getTime() > now.getTime() - DRILL_MIN_AGE_MS) return;
    if (!(await claimPanelBackupDrill(db, backup.id))) return;

    const directory = await mkdtemp(join(tmpdir(), "enerthya-panel-drill-"));
    try {
      const s3 = s3ConfigFromEnv();
      if (!s3 || !backup.storagePath?.startsWith(`s3://${s3.bucket}/`)) {
        throw new Error("The bucket that holds this copy is not configured.");
      }
      const body = await getObject(s3, backup.storagePath.slice(`s3://${s3.bucket}/`.length));
      const fileName = `${backup.id}.dump`;
      await writeFile(join(directory, fileName), body);

      const runtime = await connectRuntime();
      if (!runtime) throw new Error("No container runtime answered.");
      await verifyDump(runtime, {
        id: backup.id,
        directory,
        fileName,
        image: backup.sourceImage ?? "postgres:17-alpine",
        expected: backup.tableCounts ?? [],
      });

      await finishPanelBackupDrill(db, backup.id, {
        drillState: "succeeded",
        drillNote: describeVerifiedRestore(backup.tableCounts ?? []),
      });
      logger.info({ backupId: backup.id }, "panel backup drill verified");
      await notifyPanelBackupDrillRecovery(backup.id);
    } catch (error) {
      const note = error instanceof Error ? error.message : "The drill failed.";
      await finishPanelBackupDrill(db, backup.id, {
        drillState: "failed",
        drillNote: note,
      });
      logger.error({ backupId: backup.id, error: note }, "panel backup drill failed");
      await notifyPanelBackupDrillFailure(backup.id, note);
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  });
}
/**
 * Only an install sets the directory. A development worker has none, and the
 * database it points at is nobody's to copy.
 */
export function startPanelBackups(databaseUrl: string): ChannelListener | null {
  const directory = process.env.ENERTHYA_PANEL_BACKUP_DIR;
  if (!directory) return null;
  const run = () =>
    void (async () => {
      await runPanelBackups(directory);
      // Off-site copies are restored on their own schedule, so a backup that is
      // not due does not hold a drill back, and a drill never delays a copy.
      await runPanelBackupDrill();
    })().catch((error: unknown) =>
      logger.error(
        { error: error instanceof Error ? error.message : String(error) },
        "could not look for due panel backups",
      ),
    );
  run();
  const timer = setInterval(run, CHECK_MS);
  timer.unref();
  return listenToChannel(databaseUrl, "panel_backup", run);
}
