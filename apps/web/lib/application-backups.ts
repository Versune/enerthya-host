import { randomUUID } from "node:crypto";
import {
  enqueueApplicationBackupJob,
  enqueueApplicationDrillJob,
  enqueueApplicationRestoreJob,
} from "@enerthya/core/queue";
import {
  type ApplicationBackupSummary,
  getDb,
  insertApplicationBackup,
  selectApplication,
  selectApplicationBackupJob,
  selectApplicationBackups,
  selectLatestApplicationBackups,
  setApplicationBackupSchedule,
  updateApplicationBackup,
} from "@enerthya/db";
import { QueueUnavailableError } from "./databases";

export type ApplicationBackupRow = ApplicationBackupSummary;

export function listLatestApplicationBackups(
  organizationId: string,
): Promise<ApplicationBackupRow[]> {
  return selectLatestApplicationBackups(getDb(), organizationId);
}

/** The newest backups of one application, for its own page. */
export function listApplicationBackups(
  organizationId: string,
  applicationId: string,
  limit: number,
): Promise<ApplicationBackupRow[]> {
  return selectApplicationBackups(getDb(), organizationId, applicationId, limit, 0);
}

export async function getApplicationBackupHistory(
  organizationId: string,
  applicationId: string,
  limit: number,
  offset: number,
) {
  const db = getDb();
  const application = await selectApplication(db, organizationId, applicationId);
  if (!application) return null;

  const backups = await selectApplicationBackups(
    db,
    organizationId,
    applicationId,
    limit + 1,
    offset,
  );
  return { application, backups: backups.slice(0, limit), hasOlder: backups.length > limit };
}

/** Queues a copy of every data folder; the worker verifies it before it counts. */
export async function createApplicationBackup(
  organizationId: string,
  applicationId: string,
): Promise<string> {
  const db = getDb();
  const application = await selectApplication(db, organizationId, applicationId);
  if (!application) throw new Error("Application not found");
  if (!application.dataPaths || application.dataPaths.length === 0) {
    throw new Error("This application has no data folders to back up");
  }

  const id = randomUUID();
  await insertApplicationBackup(db, applicationId, id);

  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueApplicationBackupJob(redisUrl, id);
  } catch (error) {
    throw new QueueUnavailableError(
      error instanceof Error ? error.message : "The queue is unreachable.",
    );
  }
  return id;
}

/**
 * Queues a non-destructive drill of one finished backup: the worker restores
 * the stored archive into throwaway volumes and compares every folder. It does
 * not touch the application's containers or volumes.
 */
export async function requestApplicationBackupDrill(
  organizationId: string,
  backupId: string,
): Promise<string> {
  const db = getDb();
  const backup = await selectApplicationBackupJob(db, backupId);
  if (!backup || backup.organizationId !== organizationId) {
    throw new Error("Backup not found");
  }
  if (backup.status !== "succeeded") {
    throw new Error("Only a finished backup can be drilled");
  }
  if (!backup.storagePath || !backup.folders?.length) {
    throw new Error("Only a finished backup with a stored archive can be drilled");
  }

  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueApplicationDrillJob(redisUrl, backupId);
  } catch (error) {
    throw new QueueUnavailableError(
      error instanceof Error ? error.message : "The queue is unreachable.",
    );
  }

  await updateApplicationBackup(db, backupId, {
    drillState: "queued",
    drillNote: "Queued.",
  });
  return backupId;
}

/** Turns automatic data backups on (interval set) or off (null). */
export async function setApplicationSchedule(
  organizationId: string,
  applicationId: string,
  input: { intervalHours: number | null; retentionDays: number | null },
): Promise<void> {
  const db = getDb();
  if (!(await selectApplication(db, organizationId, applicationId))) {
    throw new Error("Application not found");
  }
  await setApplicationBackupSchedule(db, applicationId, {
    intervalHours: input.intervalHours && input.intervalHours > 0 ? input.intervalHours : null,
    retentionDays: input.retentionDays && input.retentionDays > 0 ? input.retentionDays : null,
  });
}

/**
 * Queues a restore of one verified backup over the application's data folders.
 * Ownership is proved through the backup's organization, so another tenant's id
 * resolves to nothing.
 */
export async function requestApplicationRestore(
  organizationId: string,
  backupId: string,
): Promise<string> {
  const db = getDb();
  const backup = await selectApplicationBackupJob(db, backupId);
  if (!backup || backup.organizationId !== organizationId) {
    throw new Error("Backup not found");
  }
  if (backup.status !== "succeeded") {
    throw new Error("Only a finished backup can be restored");
  }

  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueApplicationRestoreJob(redisUrl, backupId);
  } catch (error) {
    throw new QueueUnavailableError(
      error instanceof Error ? error.message : "The queue is unreachable.",
    );
  }

  await updateApplicationBackup(db, backupId, { restoreState: "queued", restoreNote: "Queued." });
  return backupId;
}
