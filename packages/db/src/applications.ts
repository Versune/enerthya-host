import { and, asc, count, eq, inArray, notExists, sql } from "drizzle-orm";
import type { Database } from "./client";
import { applications, deployments, environments, projects, servers } from "./schema";

export type ApplicationSummary = {
  id: string;
  name: string;
  slug: string;
  sourceType: "git" | "image";
  kind: "web" | "service" | "compose";
  gitUrl: string | null;
  gitBranch: string;
  dockerImage: string | null;
  registryHost: string | null;
  registryUsername: string | null;
  /** Whether a registry token is stored; the token itself is never selected here. */
  registryTokenSet: boolean;
  buildType: (typeof applications.$inferSelect)["buildType"];
  port: number;
  healthcheckPath: string;
  /** Host paths a background service mounts; null means none. */
  volumes: { source: string; target: string }[] | null;
  /** Folders in the container that survive a deployment; null means none. */
  dataPaths: string[] | null;
  /** Hours between automatic data-folder backups; null means no schedule. */
  backupIntervalHours: number | null;
  /** Days a successful data-folder backup is kept; null means no retention window. */
  backupRetentionDays: number | null;
  /** When the scheduler last enqueued a data-folder backup; null means never. */
  lastBackupAt: Date | null;
  memoryMb: number;
  /** Thousandths of a processor. */
  cpuMillis: number;
  /** Deployment logs older than this many days are cleared; 0 keeps them. */
  logRetentionDays: number;
  previewsEnabled: boolean;
  scanOnDeploy: boolean;
  previewDomain: string | null;
  previewParentId: string | null;
  previewNumber: number | null;
  environmentId: string;
  environmentName: string;
  environmentSlug: string;
  projectId: string;
  projectName: string;
  /** The host the application is placed on; null means this machine. */
  serverId: string | null;
  serverName: string | null;
  serverIsLocal: boolean | null;
  serverHost: string | null;
  serverServesDomains: boolean | null;
};

export async function selectApplications(
  db: Database,
  organizationId: string,
): Promise<ApplicationSummary[]> {
  return db
    .select({
      id: applications.id,
      name: applications.name,
      slug: applications.slug,
      sourceType: applications.sourceType,
      kind: applications.kind,
      gitUrl: applications.gitUrl,
      gitBranch: applications.gitBranch,
      dockerImage: applications.dockerImage,
      registryHost: applications.registryHost,
      registryUsername: applications.registryUsername,
      registryTokenSet: sql<boolean>`${applications.registryTokenEncrypted} is not null`,
      buildType: applications.buildType,
      port: applications.port,
      healthcheckPath: applications.healthcheckPath,
      volumes: applications.volumes,
      dataPaths: applications.dataPaths,
      backupIntervalHours: applications.backupIntervalHours,
      backupRetentionDays: applications.backupRetentionDays,
      lastBackupAt: applications.lastBackupAt,
      memoryMb: applications.memoryMb,
      cpuMillis: applications.cpuMillis,
      logRetentionDays: applications.logRetentionDays,
      previewsEnabled: applications.previewsEnabled,
      scanOnDeploy: applications.scanOnDeploy,
      previewDomain: applications.previewDomain,
      previewParentId: applications.previewParentId,
      previewNumber: applications.previewNumber,
      environmentId: applications.environmentId,
      environmentName: environments.name,
      environmentSlug: environments.slug,
      projectId: projects.id,
      projectName: projects.name,
      serverId: applications.serverId,
      serverName: servers.name,
      serverIsLocal: servers.isLocal,
      serverHost: servers.host,
      serverServesDomains: servers.servesDomains,
    })
    .from(applications)
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .leftJoin(servers, eq(applications.serverId, servers.id))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(asc(projects.name), asc(environments.slug), asc(applications.name));
}

export async function selectApplication(
  db: Database,
  organizationId: string,
  applicationId: string,
): Promise<ApplicationSummary | null> {
  const [row] = await db
    .select({
      id: applications.id,
      name: applications.name,
      slug: applications.slug,
      sourceType: applications.sourceType,
      kind: applications.kind,
      gitUrl: applications.gitUrl,
      gitBranch: applications.gitBranch,
      dockerImage: applications.dockerImage,
      registryHost: applications.registryHost,
      registryUsername: applications.registryUsername,
      registryTokenSet: sql<boolean>`${applications.registryTokenEncrypted} is not null`,
      buildType: applications.buildType,
      port: applications.port,
      healthcheckPath: applications.healthcheckPath,
      volumes: applications.volumes,
      dataPaths: applications.dataPaths,
      backupIntervalHours: applications.backupIntervalHours,
      backupRetentionDays: applications.backupRetentionDays,
      lastBackupAt: applications.lastBackupAt,
      memoryMb: applications.memoryMb,
      cpuMillis: applications.cpuMillis,
      logRetentionDays: applications.logRetentionDays,
      previewsEnabled: applications.previewsEnabled,
      scanOnDeploy: applications.scanOnDeploy,
      previewDomain: applications.previewDomain,
      previewParentId: applications.previewParentId,
      previewNumber: applications.previewNumber,
      environmentId: applications.environmentId,
      environmentName: environments.name,
      environmentSlug: environments.slug,
      projectId: projects.id,
      projectName: projects.name,
      serverId: applications.serverId,
      serverName: servers.name,
      serverIsLocal: servers.isLocal,
      serverHost: servers.host,
      serverServesDomains: servers.servesDomains,
    })
    .from(applications)
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .leftJoin(servers, eq(applications.serverId, servers.id))
    .where(and(eq(applications.id, applicationId), eq(projects.organizationId, organizationId)))
    .limit(1);
  return row ?? null;
}

export async function environmentBelongsTo(
  db: Database,
  organizationId: string,
  environmentId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: environments.id })
    .from(environments)
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(environments.id, environmentId), eq(projects.organizationId, organizationId)))
    .limit(1);
  return rows.length > 0;
}

export async function applicationSlugTaken(
  db: Database,
  environmentId: string,
  slug: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: applications.id })
    .from(applications)
    .where(and(eq(applications.environmentId, environmentId), eq(applications.slug, slug)))
    .limit(1);
  return rows.length > 0;
}

export async function insertApplication(
  db: Database,
  values: typeof applications.$inferInsert,
): Promise<string> {
  const [row] = await db.insert(applications).values(values).returning({ id: applications.id });
  if (!row) throw new Error("The application could not be stored");
  return row.id;
}

/** How many applications the organization owns. */
export async function countApplications(db: Database, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(applications)
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId));
  return Number(row?.value ?? 0);
}

/** Which of these application ids still have a row. */
export async function selectExistingApplicationIds(
  db: Database,
  ids: string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: applications.id })
    .from(applications)
    .where(inArray(applications.id, ids));
  return new Set(rows.map((row) => row.id));
}

/** What an operator may change on an existing application. The slug is absent on
 * purpose: container and volume names are derived from it. */
export type ApplicationSettings = Pick<
  typeof applications.$inferInsert,
  | "name"
  | "sourceType"
  | "gitUrl"
  | "gitBranch"
  | "dockerImage"
  | "registryHost"
  | "registryUsername"
  | "registryTokenEncrypted"
  | "buildType"
  | "port"
  | "healthcheckPath"
  | "volumes"
  | "dataPaths"
  | "memoryMb"
  | "cpuMillis"
  | "logRetentionDays"
  | "previewsEnabled"
  | "scanOnDeploy"
  | "previewDomain"
  | "deployKeyEncrypted"
>;

/**
 * Stores new settings unless a deployment of this application is queued or
 * running: an interrupted one resumes from its finished steps, and those were
 * done with the old settings. The condition is part of the UPDATE, so nothing
 * can be claimed between a check and the write.
 */
export async function updateApplicationSettings(
  db: Database,
  organizationId: string,
  id: string,
  values: ApplicationSettings,
): Promise<"updated" | "busy" | "missing"> {
  const owned = and(
    eq(applications.id, id),
    inArray(
      applications.environmentId,
      db
        .select({ id: environments.id })
        .from(environments)
        .innerJoin(projects, eq(environments.projectId, projects.id))
        .where(eq(projects.organizationId, organizationId)),
    ),
  );
  const updated = await db
    .update(applications)
    .set({ ...values, updatedAt: new Date() })
    .where(
      and(
        owned,
        notExists(
          db
            .select({ id: deployments.id })
            .from(deployments)
            .where(
              and(
                eq(deployments.applicationId, id),
                inArray(deployments.status, ["queued", "building", "deploying", "healthcheck"]),
              ),
            ),
        ),
      ),
    )
    .returning({ id: applications.id });
  if (updated.length > 0) return "updated";

  const existing = await db
    .select({ id: applications.id })
    .from(applications)
    .where(owned)
    .limit(1);
  return existing.length > 0 ? "busy" : "missing";
}

export async function removeApplication(
  db: Database,
  organizationId: string,
  id: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: applications.id })
    .from(applications)
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(applications.id, id), eq(projects.organizationId, organizationId)))
    .limit(1);
  if (rows.length === 0) return false;

  const deleted = await db
    .delete(applications)
    .where(eq(applications.id, id))
    .returning({ id: applications.id });
  return deleted.length > 0;
}

export type DeployHook = {
  id: string;
  name: string;
  gitBranch: string;
  autoDeploy: boolean;
  /** Legacy plaintext; only present on rows created before the secret was encrypted. */
  webhookSecret: string | null;
  webhookSecretEncrypted: string | null;
  deployKeyEncrypted: string | null;
};

export async function selectDeployHook(
  db: Database,
  applicationId: string,
): Promise<DeployHook | null> {
  const [row] = await db
    .select({
      id: applications.id,
      name: applications.name,
      gitBranch: applications.gitBranch,
      autoDeploy: applications.autoDeploy,
      webhookSecret: applications.webhookSecret,
      webhookSecretEncrypted: applications.webhookSecretEncrypted,
      deployKeyEncrypted: applications.deployKeyEncrypted,
    })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .limit(1);
  return row ?? null;
}

/** Stores a newly encrypted secret and clears the legacy plaintext one. */
export async function setWebhookSecret(
  db: Database,
  applicationId: string,
  encrypted: string,
): Promise<void> {
  await db
    .update(applications)
    .set({ webhookSecretEncrypted: encrypted, webhookSecret: null })
    .where(eq(applications.id, applicationId));
}
