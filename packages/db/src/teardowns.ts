import { and, eq } from "drizzle-orm";
import type { Database } from "./client";
import {
  applicationBackups,
  applications,
  backups,
  databases,
  environments,
  organizations,
  organizationTeardowns,
  projects,
  servers,
} from "./schema";
import { type RemoteServer, selectApplicationServers, selectProxyServers } from "./servers";

export type OrganizationTeardownManifest = {
  applicationIds: string[];
  /**
   * Applications that ran on another host, with what it takes to reach it: the
   * server rows go with the organization. The key stays encrypted. Missing in a
   * manifest an earlier release wrote.
   */
  remoteApplications?: { applicationId: string; server: RemoteServer }[];
  /** Servers of the organization with a proxy on them. Missing in an older manifest. */
  remoteProxies?: RemoteServer[];
  databases: { id: string; volumeName: string }[];
  backups: {
    id: string;
    destination: (typeof backups.$inferSelect)["destination"];
    storagePath: string | null;
  }[];
  /** Data-folder archives of the organization's applications. Missing in an older manifest. */
  applicationBackups?: {
    id: string;
    destination: (typeof applicationBackups.$inferSelect)["destination"];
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

  const applicationBackupRows = await db
    .select({
      id: applicationBackups.id,
      destination: applicationBackups.destination,
      storagePath: applicationBackups.storagePath,
    })
    .from(applicationBackups)
    .innerJoin(applications, eq(applicationBackups.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId));

  const remoteApplications: { applicationId: string; server: RemoteServer }[] = [];
  for (const { id } of applicationRows) {
    for (const server of await selectApplicationServers(db, id)) {
      if (server) remoteApplications.push({ applicationId: id, server });
    }
  }

  const owned = new Set(
    (
      await db
        .select({ id: servers.id })
        .from(servers)
        .where(eq(servers.organizationId, organizationId))
    ).map((row) => row.id),
  );
  const remoteProxies = (await selectProxyServers(db)).filter((server) => owned.has(server.id));

  const manifest: OrganizationTeardownManifest = {
    applicationIds: applicationRows.map((row) => row.id),
    remoteApplications,
    remoteProxies,
    databases: databaseRows,
    backups: backupRows,
    applicationBackups: applicationBackupRows,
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
