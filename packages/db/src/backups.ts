import { and, desc, eq, isNotNull, lt } from "drizzle-orm";
import type { Database } from "./client";
import { backups, databases, environments, projects } from "./schema";

export type BackupSummary = {
  id: string;
  databaseId: string;
  status: (typeof backups.$inferSelect)["status"];
  destination: (typeof backups.$inferSelect)["destination"];
  sizeBytes: number | null;
  verifiedAt: Date | null;
  restoreState: string | null;
  restoredDatabase: string | null;
  restoredAt: Date | null;
  restoreNote: string | null;
  error: string | null;
  createdAt: Date;
};

export type BackupJobRow = {
  id: string;
  databaseId: string;
  databaseName: string;
  engine: (typeof databases.$inferSelect)["engine"];
  version: string;
  volumeName: string;
  credentialsEncrypted: string;
  status: (typeof backups.$inferSelect)["status"];
  destination: (typeof backups.$inferSelect)["destination"];
  storagePath: string | null;
  contentDigest: string | null;
  tableCounts: { table: string; rows: number }[] | null;
  restoreState: string | null;
  restoredDatabase: string | null;
  /** Where the database runs; null is this machine. */
  serverId: string | null;
  organizationId: string;
};

const backupSummary = {
  id: backups.id,
  databaseId: backups.databaseId,
  status: backups.status,
  destination: backups.destination,
  sizeBytes: backups.sizeBytes,
  verifiedAt: backups.verifiedAt,
  restoreState: backups.restoreState,
  restoredDatabase: backups.restoredDatabase,
  restoredAt: backups.restoredAt,
  restoreNote: backups.restoreNote,
  error: backups.error,
  createdAt: backups.createdAt,
};

/** The newest backup for each database of one organization. */
export async function selectLatestBackups(
  db: Database,
  organizationId: string,
): Promise<BackupSummary[]> {
  return db
    .selectDistinctOn([backups.databaseId], backupSummary)
    .from(backups)
    .innerJoin(databases, eq(backups.databaseId, databases.id))
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(backups.databaseId, desc(backups.createdAt), desc(backups.id));
}

export function selectDatabaseBackups(
  db: Database,
  organizationId: string,
  databaseId: string,
  limit: number,
  offset: number,
): Promise<BackupSummary[]> {
  return db
    .select(backupSummary)
    .from(backups)
    .innerJoin(databases, eq(backups.databaseId, databases.id))
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(projects.organizationId, organizationId), eq(backups.databaseId, databaseId)))
    .orderBy(desc(backups.createdAt), desc(backups.id))
    .limit(limit)
    .offset(offset);
}

export async function insertBackup(db: Database, databaseId: string, id: string): Promise<void> {
  await db.insert(backups).values({ id, databaseId, destination: "local" });
}

export async function updateBackup(
  db: Database,
  id: string,
  patch: {
    status?: BackupSummary["status"];
    destination?: BackupSummary["destination"];
    storagePath?: string;
    contentDigest?: string;
    sizeBytes?: number;
    verifiedAt?: Date;
    tableCounts?: { table: string; rows: number }[];
    restoreState?: string;
    restoredDatabase?: string;
    restoredAt?: Date;
    restoreNote?: string;
    error?: string;
    startedAt?: Date;
    finishedAt?: Date;
  },
): Promise<void> {
  await db.update(backups).set(patch).where(eq(backups.id, id));
}

/** Every dump recorded for a database, so its removal can delete the files. */
export async function selectDatabaseBackupFiles(
  db: Database,
  databaseId: string,
): Promise<
  {
    id: string;
    destination: (typeof backups.$inferSelect)["destination"];
    storagePath: string | null;
  }[]
> {
  return db
    .select({
      id: backups.id,
      destination: backups.destination,
      storagePath: backups.storagePath,
    })
    .from(backups)
    .where(eq(backups.databaseId, databaseId));
}

/**
 * Backups left behind by a worker that died: scheduled jobs never picked up
 * and running jobs whose start is older than the caller's grace window.
 */
export async function selectStaleBackups(
  db: Database,
  status: "scheduled" | "running",
  before: Date,
): Promise<{ id: string }[]> {
  const ageColumn = status === "running" ? backups.startedAt : backups.createdAt;
  return db
    .select({ id: backups.id })
    .from(backups)
    .where(and(eq(backups.status, status), lt(ageColumn, before)))
    .limit(100);
}

export async function selectBackupJob(
  db: Database,
  backupId: string,
): Promise<BackupJobRow | null> {
  const [row] = await db
    .select({
      id: backups.id,
      databaseId: databases.id,
      databaseName: databases.name,
      engine: databases.engine,
      version: databases.version,
      volumeName: databases.volumeName,
      credentialsEncrypted: databases.credentialsEncrypted,
      status: backups.status,
      destination: backups.destination,
      storagePath: backups.storagePath,
      contentDigest: backups.contentDigest,
      tableCounts: backups.tableCounts,
      restoreState: backups.restoreState,
      restoredDatabase: backups.restoredDatabase,
      serverId: databases.serverId,
      organizationId: projects.organizationId,
    })
    .from(backups)
    .innerJoin(databases, eq(backups.databaseId, databases.id))
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(backups.id, backupId))
    .limit(1);
  return row ?? null;
}

/** Return the database identity only within the current organization. */
export async function findManagedDatabase(
  db: Database,
  organizationId: string,
  databaseId: string,
): Promise<{ name: string } | null> {
  const [row] = await db
    .select({ name: databases.name })
    .from(databases)
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(databases.id, databaseId), eq(projects.organizationId, organizationId)))
    .limit(1);
  return row ?? null;
}

export type ScheduledDatabase = {
  id: string;
  name: string;
  intervalHours: number | null;
  retentionDays: number | null;
  lastBackupAt: Date | null;
  organizationId: string;
};

/**
 * Databases that want automatic backups. The worker decides which are due with
 * `isBackupDue`, so the query stays a plain read.
 */
export async function selectScheduledDatabases(db: Database): Promise<ScheduledDatabase[]> {
  return db
    .select({
      id: databases.id,
      name: databases.name,
      intervalHours: databases.backupIntervalHours,
      retentionDays: databases.backupRetentionDays,
      lastBackupAt: databases.lastBackupAt,
      organizationId: projects.organizationId,
    })
    .from(databases)
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(databases.status, "running"), isNotNull(databases.backupIntervalHours)));
}

export async function setBackupSchedule(
  db: Database,
  databaseId: string,
  patch: { intervalHours: number | null; retentionDays: number | null },
): Promise<void> {
  await db
    .update(databases)
    .set({
      backupIntervalHours: patch.intervalHours,
      backupRetentionDays: patch.retentionDays,
      updatedAt: new Date(),
    })
    .where(eq(databases.id, databaseId));
}

/** Records that a backup was enqueued, so the next run waits a full interval. */
export async function markBackupEnqueued(
  db: Database,
  databaseId: string,
  at: Date,
): Promise<void> {
  await db
    .update(databases)
    .set({ lastBackupAt: at, updatedAt: at })
    .where(eq(databases.id, databaseId));
}

export type BackupFileRow = {
  id: string;
  createdAt: Date;
  destination: (typeof backups.$inferSelect)["destination"];
  storagePath: string | null;
};

/** Successful backups of one database older than the cutoff, newest first. */
export async function selectBackupsCreatedBefore(
  db: Database,
  databaseId: string,
  cutoff: Date,
): Promise<BackupFileRow[]> {
  return db
    .select({
      id: backups.id,
      createdAt: backups.createdAt,
      destination: backups.destination,
      storagePath: backups.storagePath,
    })
    .from(backups)
    .where(
      and(
        eq(backups.databaseId, databaseId),
        eq(backups.status, "succeeded"),
        lt(backups.createdAt, cutoff),
      ),
    )
    .orderBy(desc(backups.createdAt));
}

export async function selectNewestSuccessfulBackupId(
  db: Database,
  databaseId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: backups.id })
    .from(backups)
    .where(and(eq(backups.databaseId, databaseId), eq(backups.status, "succeeded")))
    .orderBy(desc(backups.createdAt))
    .limit(1);
  return row?.id ?? null;
}

export async function deleteBackupRecord(db: Database, id: string): Promise<void> {
  await db.delete(backups).where(eq(backups.id, id));
}

/**
 * Restore databases that are still on the server after the cutoff. Nothing else
 * collects them: a restore is meant to be inspected and then dropped, by the
 * operator or by the worker's sweep.
 */
export async function selectExpiredRestores(db: Database, before: Date): Promise<{ id: string }[]> {
  return db
    .select({ id: backups.id })
    .from(backups)
    .where(and(eq(backups.restoreState, "succeeded"), lt(backups.restoredAt, before)));
}
