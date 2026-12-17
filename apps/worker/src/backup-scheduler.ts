/**
 * Scheduled backups and retention.
 *
 * The scheduler is a plain interval in the worker rather than a BullMQ repeat
 * job: the work it does is "look at the databases and enqueue what is due",
 * which is cheap, idempotent and easy to reason about if the panel and the
 * worker disagree about the clock.
 */
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { deleteObject, isBackupDue, retentionCutoff, selectExpiredBackups } from "@enerthya/core";
import { enqueueApplicationBackupJob, enqueueBackupJob } from "@enerthya/core/queue";
import type { S3Config } from "@enerthya/core/s3";
import {
  deleteApplicationBackupRecord,
  deleteBackupRecord,
  getDb,
  insertApplicationBackup,
  insertBackup,
  markApplicationBackupEnqueued,
  markBackupEnqueued,
  selectApplicationBackupsCreatedBefore,
  selectBackupsCreatedBefore,
  selectNewestSuccessfulApplicationBackupId,
  selectNewestSuccessfulBackupId,
  selectScheduledApplications,
  selectScheduledDatabases,
  selectStaleApplicationBackups,
  selectStaleBackups,
  updateApplicationBackup,
  updateBackup,
} from "@enerthya/db";
import { logger } from "./log";
import { notifyApplicationBackupFailure, notifyBackupFailure } from "./notify";
import { resolveS3Config } from "./storage-provider";

const SWEEP_INTERVAL_MS = 5 * 60_000;
const SCHEDULED_GRACE_MS = 10 * 60_000;
const RUNNING_GRACE_MS = 30 * 60_000;

/**
 * Rescues backups whose worker died: a scheduled row older than the grace
 * window is enqueued again (the job id makes this idempotent), and a running
 * row that never finished is marked failed so the next scheduled backup is
 * not blocked by a row stuck in progress forever.
 */
export async function recoverInterruptedBackups(
  redisUrl: string,
  now = new Date(),
): Promise<{ requeued: number; failed: number }> {
  const db = getDb();
  const scheduled = await selectStaleBackups(
    db,
    "scheduled",
    new Date(now.getTime() - SCHEDULED_GRACE_MS),
  );
  for (const backup of scheduled) await enqueueBackupJob(redisUrl, backup.id);

  const running = await selectStaleBackups(
    db,
    "running",
    new Date(now.getTime() - RUNNING_GRACE_MS),
  );
  for (const backup of running) {
    const error = "Interrupted before the backup finished.";
    await updateBackup(db, backup.id, { status: "failed", finishedAt: now, error });
    await notifyBackupFailure(backup.id, error);
  }

  const scheduledApp = await selectStaleApplicationBackups(
    db,
    "scheduled",
    new Date(now.getTime() - SCHEDULED_GRACE_MS),
  );
  for (const backup of scheduledApp) await enqueueApplicationBackupJob(redisUrl, backup.id);

  const runningApp = await selectStaleApplicationBackups(
    db,
    "running",
    new Date(now.getTime() - RUNNING_GRACE_MS),
  );
  for (const backup of runningApp) {
    const error = "Interrupted before the backup finished.";
    await updateApplicationBackup(db, backup.id, { status: "failed", finishedAt: now, error });
    await notifyApplicationBackupFailure(backup.id, error);
  }

  return {
    requeued: scheduled.length + scheduledApp.length,
    failed: running.length + runningApp.length,
  };
}

/**
 * Enqueues one backup for every scheduled database whose interval has elapsed.
 * Returns the ids created, so the caller can log them.
 */
export async function enqueueDueBackups(redisUrl: string, now = new Date()): Promise<string[]> {
  const db = getDb();
  const scheduled = await selectScheduledDatabases(db);
  const created: string[] = [];

  for (const row of scheduled) {
    const due = isBackupDue(
      { intervalHours: row.intervalHours, lastBackupAt: row.lastBackupAt },
      now,
    );
    if (!due) continue;

    const id = randomUUID();
    await insertBackup(db, row.id, id);
    await enqueueBackupJob(redisUrl, id);
    // Recorded when enqueued, not when finished: a backup that fails still
    // waits a full interval instead of being retried on every sweep.
    await markBackupEnqueued(db, row.id, now);
    created.push(id);
  }

  const applications = await selectScheduledApplications(db);
  for (const row of applications) {
    if (!row.dataPaths || row.dataPaths.length === 0) continue;
    const due = isBackupDue(
      { intervalHours: row.intervalHours, lastBackupAt: row.lastBackupAt },
      now,
    );
    if (!due) continue;

    const id = randomUUID();
    await insertApplicationBackup(db, row.id, id);
    await enqueueApplicationBackupJob(redisUrl, id);
    // Recorded on enqueue for the same reason as a database backup.
    await markApplicationBackupEnqueued(db, row.id, now);
    created.push(id);
  }

  return created;
}

/** Deletes one stored archive; refuses a path that does not match the configured storage. */
async function removeStoredBackup(
  backup: { destination: string; storagePath: string | null },
  s3: S3Config | null,
): Promise<void> {
  if (!backup.storagePath) throw new Error("The backup has no recorded storage path.");
  if (backup.destination === "local") {
    if (backup.storagePath.startsWith("s3://")) {
      throw new Error("The backup is marked local but has a remote storage path.");
    }
    await rm(backup.storagePath, { force: true });
    return;
  }
  if (!s3) throw new Error("The remote backup bucket is not configured.");
  const prefix = `s3://${s3.bucket}/`;
  const key = backup.storagePath.startsWith(prefix) ? backup.storagePath.slice(prefix.length) : "";
  if (!key) throw new Error("The backup path does not match the configured bucket.");
  await deleteObject(s3, key);
}

/**
 * Removes successful backups outside the retention window, oldest first, and
 * never the newest successful one. Returns how many rows were removed.
 */
export async function applyRetention(now = new Date()): Promise<number> {
  const db = getDb();
  const scheduled = await selectScheduledDatabases(db);
  let removed = 0;

  for (const row of scheduled) {
    const s3 = await resolveS3Config(db, row.organizationId);
    const cutoff = retentionCutoff(row.retentionDays, now);
    if (!cutoff) continue;

    const newest = await selectNewestSuccessfulBackupId(db, row.id);
    const candidates = await selectBackupsCreatedBefore(db, row.id, cutoff);
    for (const backup of selectExpiredBackups(candidates, cutoff, newest)) {
      try {
        await removeStoredBackup(backup, s3);
        await deleteBackupRecord(db, backup.id);
        removed += 1;
      } catch (error) {
        // A file that cannot be deleted is not worth stopping the sweep for;
        // the row stays so the next run tries again.
        logger.warn({ backupId: backup.id, err: (error as Error).message }, "retention failed");
      }
    }
  }

  const applications = await selectScheduledApplications(db);
  for (const row of applications) {
    const s3 = await resolveS3Config(db, row.organizationId);
    const cutoff = retentionCutoff(row.retentionDays, now);
    if (!cutoff) continue;

    const newest = await selectNewestSuccessfulApplicationBackupId(db, row.id);
    const candidates = await selectApplicationBackupsCreatedBefore(db, row.id, cutoff);
    for (const backup of selectExpiredBackups(candidates, cutoff, newest)) {
      try {
        await removeStoredBackup(backup, s3);
        await deleteApplicationBackupRecord(db, backup.id);
        removed += 1;
      } catch (error) {
        logger.warn(
          { backupId: backup.id, err: (error as Error).message },
          "application backup retention failed",
        );
      }
    }
  }

  return removed;
}

export function startBackupScheduler(redisUrl: string, intervalMs = SWEEP_INTERVAL_MS): () => void {
  let running = false;

  const sweep = async () => {
    // A slow sweep must not overlap with the next tick.
    if (running) return;
    running = true;
    try {
      const recovered = await recoverInterruptedBackups(redisUrl);
      if (recovered.requeued > 0 || recovered.failed > 0) {
        logger.info(recovered, "interrupted backups recovered");
      }
      const created = await enqueueDueBackups(redisUrl);
      if (created.length > 0) logger.info({ count: created.length }, "backups enqueued");
      const removed = await applyRetention();
      if (removed > 0) logger.info({ count: removed }, "backups removed by retention");
    } catch (error) {
      logger.error({ err: (error as Error).message }, "sweep failed");
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void sweep(), intervalMs);
  timer.unref();
  void sweep();
  return () => clearInterval(timer);
}
