import { and, eq } from "drizzle-orm";
import type { Database } from "./client";
import {
  applications,
  backups,
  databases,
  environments,
  organizations,
  organizationTeardowns,
  projects,
} from "./schema";

export type OrganizationTeardownManifest = {
  applicationIds: string[];
  databases: { id: string; volumeName: string }[];
  backups: {
    id: string;
    destination: (typeof backups.$inferSelect)["destination"];
    storagePath: string | null;
  }[];
};

/** Whether the organization row still exists (a retried teardown checks this). */
export async function organizationExists(db: Database, organizationId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  return Boolean(row);
}

/**
 * Runs before better-auth deletes the organization row: captures every handle
 * the worker needs, while the child rows still exist.
 */
export async function snapshotOrganizationTeardown(
  db: Database,
  organizationId: string,
): Promise<OrganizationTeardownManifest> {
  const applicationRows = await db
    .select({ id: applications.id })
    .from(applications)
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId));

  const databaseRows = await db
    .select({ id: databases.id, volumeName: databases.volumeName })
    .from(databases)
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId));

  const backupRows = await db
    .select({
      id: backups.id,
      destination: backups.destination,
      storagePath: backups.storagePath,
    })
    .from(backups)
    .innerJoin(databases, eq(backups.databaseId, databases.id))
    .innerJoin(environments, eq(databases.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId));

  const manifest: OrganizationTeardownManifest = {
    applicationIds: applicationRows.map((row) => row.id),
    databases: databaseRows,
    backups: backupRows,
  };

  await db
    .insert(organizationTeardowns)
    .values({ id: organizationId, organizationId, manifest })
    .onConflictDoUpdate({
      target: organizationTeardowns.organizationId,
      set: { manifest, status: "pending", updatedAt: new Date() },
    });

  return manifest;
}

export async function selectOrganizationTeardown(
  db: Database,
  organizationId: string,
): Promise<OrganizationTeardownManifest | null> {
  const [row] = await db
    .select({ manifest: organizationTeardowns.manifest })
    .from(organizationTeardowns)
    .where(eq(organizationTeardowns.organizationId, organizationId))
    .limit(1);
  return (row?.manifest as OrganizationTeardownManifest | undefined) ?? null;
}

export async function listPendingOrganizationTeardowns(db: Database): Promise<string[]> {
  const rows = await db
    .select({ organizationId: organizationTeardowns.organizationId })
    .from(organizationTeardowns)
    .where(eq(organizationTeardowns.status, "pending"));
  return rows.map((row) => row.organizationId);
}

export async function deleteOrganizationTeardown(
  db: Database,
  organizationId: string,
): Promise<void> {
  await db
    .delete(organizationTeardowns)
    .where(eq(organizationTeardowns.organizationId, organizationId));
}

/** Records one failed attempt without losing the manifest. */
export async function markOrganizationTeardownFailed(
  db: Database,
  organizationId: string,
): Promise<void> {
  await db
    .update(organizationTeardowns)
    .set({ status: "failed", updatedAt: new Date() })
    .where(
      and(
        eq(organizationTeardowns.organizationId, organizationId),
        eq(organizationTeardowns.status, "pending"),
      ),
    );
}
