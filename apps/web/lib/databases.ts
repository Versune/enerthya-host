import { randomBytes, randomUUID } from "node:crypto";
import { decryptSecret, encryptSecret } from "@enerthya/core/crypto";
import { type DatabaseCredentials, databaseUrls } from "@enerthya/core/database-address";
import {
  DATABASE_ENGINES,
  engineVersionRefusal,
  isManagedEngine,
  type ManagedEngine,
} from "@enerthya/core/database-engines";
import {
  enqueueBackupJob,
  enqueueDatabaseJob,
  enqueueDropRestoreJob,
  enqueueRestoreJob,
} from "@enerthya/core/queue";
import { targetRefusal } from "@enerthya/core/target";
import {
  type BackupSummary,
  countDatabases,
  environmentInOrganization,
  findManagedDatabase,
  findServer,
  getDb,
  insertBackup,
  insertManagedDatabase,
  type ManagedDatabaseSummary,
  selectBackupJob,
  selectDatabaseBackups,
  selectLatestBackups,
  selectManagedDatabaseCredentials,
  selectManagedDatabases,
  setBackupSchedule,
  updateBackup,
} from "@enerthya/db";
import { MAX_DATABASES_PER_ORGANIZATION, QuotaExceededError } from "./quota";

export type DatabaseRow = ManagedDatabaseSummary;

export class QueueUnavailableError extends Error {}

/** The chosen server cannot hold a database: not this organization's, or not reachable. */
export class DatabasePlacementError extends Error {}

export function listManagedDatabases(organizationId: string): Promise<DatabaseRow[]> {
  return selectManagedDatabases(getDb(), organizationId);
}

/** The connection strings an operator copies; only admins ever see them. */
export async function connectionStrings(
  organizationId: string,
  database: DatabaseRow,
): Promise<{ fromApplications: string; fromHost: string } | null> {
  if (database.status !== "running" || !database.port) return null;
  const row = await selectManagedDatabaseCredentials(getDb(), organizationId, database.id);
  if (!row) return null;
  const credentials = JSON.parse(decryptSecret(row.credentialsEncrypted)) as DatabaseCredentials;
  const engine = isManagedEngine(database.engine) ? database.engine : "postgres";
  return databaseUrls(database.id, credentials, database.port, engine);
}

/** Turns a database's automatic backups on (interval set) or off (null). */
export async function setDatabaseSchedule(
  organizationId: string,
  databaseId: string,
  input: { intervalHours: number | null; retentionDays: number | null },
): Promise<void> {
  const db = getDb();
  if (!(await findManagedDatabase(db, organizationId, databaseId))) {
    throw new Error("Database not found");
  }
  await setBackupSchedule(db, databaseId, {
    intervalHours: input.intervalHours && input.intervalHours > 0 ? input.intervalHours : null,
    retentionDays: input.retentionDays && input.retentionDays > 0 ? input.retentionDays : null,
  });
}

export async function createManagedDatabase(
  organizationId: string,
  input: {
    name: string;
    environmentId: string;
    engine?: ManagedEngine;
    version: string;
    serverId?: string | null;
  },
): Promise<string> {
  const db = getDb();
  const engine = input.engine ?? "postgres";
  const refusal = engineVersionRefusal(engine, input.version);
  if (refusal) throw new Error(refusal);
  if (!(await environmentInOrganization(db, organizationId, input.environmentId))) {
    throw new Error("Environment not found");
  }
  // The posted id is never trusted, as for an application: a row of this
  // organization, and a remote one with a recent successful probe.
  let serverId: string | null = null;
  if (input.serverId) {
    const server = await findServer(db, organizationId, input.serverId);
    if (!server) throw new DatabasePlacementError("That server is not part of this organization");
    const refusal = targetRefusal(server);
    if (refusal) throw new DatabasePlacementError(refusal);
    serverId = server.id;
  }
  if ((await countDatabases(db, organizationId)) >= MAX_DATABASES_PER_ORGANIZATION) {
    throw new QuotaExceededError(
      `This organization already has ${MAX_DATABASES_PER_ORGANIZATION} managed databases.`,
    );
  }

  const id = randomUUID();
  const credentials = {
    username: DATABASE_ENGINES[engine].username,
    password: randomBytes(24).toString("base64url"),
    database: engine === "redis" ? "0" : input.name.replace(/-/g, "_"),
  };

  await insertManagedDatabase(db, {
    id,
    environmentId: input.environmentId,
    name: input.name,
    engine,
    version: input.version,
    port: 0,
    volumeName: `enerthya-db-${id.slice(0, 8)}`,
    credentialsEncrypted: encryptSecret(JSON.stringify(credentials)),
    serverId,
  });

  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueDatabaseJob(redisUrl, id, "provision");
  } catch (error) {
    throw new QueueUnavailableError(
      error instanceof Error ? error.message : "The queue is unreachable.",
    );
  }

  return id;
}

export async function removeManagedDatabase(organizationId: string, id: string): Promise<boolean> {
  const db = getDb();
  const rows = await selectManagedDatabases(db, organizationId);
  if (!rows.some((row) => row.id === id)) return false;

  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueDatabaseJob(redisUrl, id, "remove", organizationId);
  } catch (error) {
    throw new QueueUnavailableError(
      error instanceof Error ? error.message : "The queue is unreachable.",
    );
  }

  // The row stays until the worker has stopped the container and removed the
  // volume: it is the worker's only handle, and deleting it here would leave
  // an orphaned data store with nothing left to clean up.
  return true;
}

export function listLatestBackups(organizationId: string): Promise<BackupSummary[]> {
  return selectLatestBackups(getDb(), organizationId);
}

export async function getDatabaseBackupHistory(
  organizationId: string,
  databaseId: string,
  limit: number,
  offset: number,
) {
  const db = getDb();
  const database = await findManagedDatabase(db, organizationId, databaseId);
  if (!database) return null;

  const backups = await selectDatabaseBackups(db, organizationId, databaseId, limit + 1, offset);
  return { database, backups: backups.slice(0, limit), hasOlder: backups.length > limit };
}

/**
 * Queues a restore check for one backup. Ownership is proved through the
 * database the backup belongs to: a backup id from another organization's
 * install resolves to no database here and is reported as not found.
 */
export async function requestRestore(organizationId: string, backupId: string): Promise<string> {
  const db = getDb();
  const backup = await selectBackupJob(db, backupId);
  if (!backup || !(await findManagedDatabase(db, organizationId, backup.databaseId))) {
    throw new Error("Backup not found");
  }
  if (backup.status !== "succeeded") {
    throw new Error("Only a finished backup can be restored");
  }

  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueRestoreJob(redisUrl, backupId);
  } catch (error) {
    throw new QueueUnavailableError(
      error instanceof Error ? error.message : "The queue is unreachable.",
    );
  }

  await updateBackup(db, backupId, { restoreState: "queued", restoreNote: "Queued." });
  return backupId;
}

/** Queues the removal of the database a finished restore created. */
export async function requestDropRestore(organizationId: string, backupId: string): Promise<void> {
  const db = getDb();
  const backup = await selectBackupJob(db, backupId);
  if (!backup || !(await findManagedDatabase(db, organizationId, backup.databaseId))) {
    throw new Error("Backup not found");
  }
  if (backup.restoreState !== "succeeded") {
    throw new Error("There is no restore to drop");
  }

  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueDropRestoreJob(redisUrl, backupId);
  } catch (error) {
    throw new QueueUnavailableError(
      error instanceof Error ? error.message : "The queue is unreachable.",
    );
  }

  await updateBackup(db, backupId, { restoreState: "dropping", restoreNote: "Dropping…" });
}

/** Queues a dump; the worker verifies it by restoring it before it counts. */
export async function createBackup(organizationId: string, databaseId: string): Promise<string> {
  const db = getDb();
  if (!(await findManagedDatabase(db, organizationId, databaseId))) {
    throw new Error("Database not found");
  }

  const id = randomUUID();
  await insertBackup(db, databaseId, id);

  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueBackupJob(redisUrl, id);
  } catch (error) {
    throw new QueueUnavailableError(
      error instanceof Error ? error.message : "The queue is unreachable.",
    );
  }
  return id;
}
