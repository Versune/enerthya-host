import { and, count, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "./client";
import { databases, environments, projects } from "./schema";

export type ManagedDatabaseSummary = {
  id: string;
  name: string;
  engine: (typeof databases.$inferSelect)["engine"];
  version: string;
  port: number;
  status: (typeof databases.$inferSelect)["status"];
  environmentId: string;
  projectName: string;
  environmentSlug: string;
  backupIntervalHours: number | null;
  backupRetentionDays: number | null;
  lastBackupAt: Date | null;
};

export async function selectManagedDatabases(
  db: Database,
  organizationId: string,
): Promise<ManagedDatabaseSummary[]> {
  return db
    .select({
      id: databases.id,
      name: databases.name,
      engine: databases.engine,
      version: databases.version,
      port: databases.port,
      status: databases.status,
      environmentId: databases.environmentId,
      projectName: projects.name,
      environmentSlug: environments.slug,
      backupIntervalHours: databases.backupIntervalHours,
      backupRetentionDays: databases.backupRetentionDays,
      lastBackupAt: databases.lastBackupAt,
    })
    .from(databases)
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(desc(databases.createdAt));
}

export async function environmentInOrganization(
  db: Database,
  organizationId: string,
  environmentId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: environments.id })
    .from(environments)
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(environments.id, environmentId), eq(projects.organizationId, organizationId)))
    .limit(1);
  return Boolean(row);
}

export async function insertManagedDatabase(
  db: Database,
  values: typeof databases.$inferInsert,
): Promise<void> {
  await db.insert(databases).values(values);
}

export async function updateManagedDatabase(
  db: Database,
  id: string,
  patch: { status?: ManagedDatabaseSummary["status"]; port?: number },
): Promise<void> {
  await db
    .update(databases)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(databases.id, id));
}

export async function deleteManagedDatabase(
  db: Database,
  organizationId: string,
  id: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: databases.id })
    .from(databases)
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(databases.id, id), eq(projects.organizationId, organizationId)))
    .limit(1);
  if (!row) return false;
  await db.delete(databases).where(eq(databases.id, id));
  return true;
}

export type ManagedDatabaseJobRow = {
  id: string;
  environmentId: string;
  name: string;
  engine: (typeof databases.$inferSelect)["engine"];
  version: string;
  volumeName: string;
  credentialsEncrypted: string;
  /** Null: this machine. */
  serverId: string | null;
};

/** How many managed databases run on one server. */
export async function countServerDatabases(db: Database, serverId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(databases)
    .where(eq(databases.serverId, serverId));
  return row?.value ?? 0;
}

/** How many managed databases the organization owns. */
export async function countDatabases(db: Database, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(databases)
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId));
  return Number(row?.value ?? 0);
}

/** Which of these managed-database ids still have a row. */
export async function selectExistingDatabaseIds(db: Database, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: databases.id })
    .from(databases)
    .where(inArray(databases.id, ids));
  return new Set(rows.map((row) => row.id));
}

/** Which of these volume names are still referenced by a managed database. */
export async function selectDatabaseVolumeNames(
  db: Database,
  names: string[],
): Promise<Set<string>> {
  if (names.length === 0) return new Set();
  const rows = await db
    .select({ volumeName: databases.volumeName })
    .from(databases)
    .where(inArray(databases.volumeName, names));
  return new Set(rows.map((row) => row.volumeName));
}

/** Whether an application deployed to this environment has a database to reach. */
export async function environmentHasDatabase(
  db: Database,
  environmentId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: databases.id })
    .from(databases)
    .where(eq(databases.environmentId, environmentId))
    .limit(1);
  return rows.length > 0;
}

/** Every environment that has a managed database, with the ids of its databases. */
export async function selectDatabaseEnvironments(db: Database): Promise<Map<string, string[]>> {
  const rows = await db
    .select({ id: databases.id, environmentId: databases.environmentId })
    .from(databases);
  const environmentsById = new Map<string, string[]>();
  for (const row of rows) {
    environmentsById.set(row.environmentId, [
      ...(environmentsById.get(row.environmentId) ?? []),
      row.id,
    ]);
  }
  return environmentsById;
}

export async function selectManagedDatabaseForWorker(
  db: Database,
  id: string,
): Promise<ManagedDatabaseJobRow | null> {
  const [row] = await db
    .select({
      id: databases.id,
      environmentId: databases.environmentId,
      name: databases.name,
      engine: databases.engine,
      version: databases.version,
      volumeName: databases.volumeName,
      credentialsEncrypted: databases.credentialsEncrypted,
      serverId: databases.serverId,
    })
    .from(databases)
    .where(eq(databases.id, id))
    .limit(1);
  return row ?? null;
}

export async function selectManagedDatabaseCredentials(
  db: Database,
  organizationId: string,
  id: string,
): Promise<{ credentialsEncrypted: string } | null> {
  const [row] = await db
    .select({ credentialsEncrypted: databases.credentialsEncrypted })
    .from(databases)
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(databases.id, id), eq(projects.organizationId, organizationId)))
    .limit(1);
  return row ?? null;
}
