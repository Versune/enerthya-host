import { and, asc, eq } from "drizzle-orm";
import type { Database } from "./client";
import { applications, environments, projects } from "./schema";

export type PreviewParent = {
  id: string;
  organizationId: string;
  environmentId: string;
  serverId: string | null;
  name: string;
  slug: string;
  sourceType: "git" | "image";
  kind: "web" | "service" | "compose";
  gitUrl: string | null;
  gitBranch: string;
  gitProvider: string | null;
  dockerImage: string | null;
  buildType: (typeof applications.$inferSelect)["buildType"];
  dockerfilePath: string | null;
  composePath: string | null;
  baseDirectory: string | null;
  port: number;
  healthcheckPath: string;
  healthcheckIntervalSeconds: number;
  replicas: number;
  volumes: { source: string; target: string }[] | null;
  dataPaths: string[] | null;
  memoryMb: number;
  cpuMillis: number;
  logRetentionDays: number;
  previewsEnabled: boolean;
  previewDomain: string | null;
  deployKeyEncrypted: string | null;
};

/** The parent application's settings needed to create or update a preview. */
export async function selectPreviewParent(
  db: Database,
  applicationId: string,
): Promise<PreviewParent | null> {
  const [row] = await db
    .select({
      id: applications.id,
      organizationId: projects.organizationId,
      environmentId: applications.environmentId,
      serverId: applications.serverId,
      name: applications.name,
      slug: applications.slug,
      sourceType: applications.sourceType,
      kind: applications.kind,
      gitUrl: applications.gitUrl,
      gitBranch: applications.gitBranch,
      gitProvider: applications.gitProvider,
      dockerImage: applications.dockerImage,
      buildType: applications.buildType,
      dockerfilePath: applications.dockerfilePath,
      composePath: applications.composePath,
      baseDirectory: applications.baseDirectory,
      port: applications.port,
      healthcheckPath: applications.healthcheckPath,
      healthcheckIntervalSeconds: applications.healthcheckIntervalSeconds,
      replicas: applications.replicas,
      volumes: applications.volumes,
      dataPaths: applications.dataPaths,
      memoryMb: applications.memoryMb,
      cpuMillis: applications.cpuMillis,
      logRetentionDays: applications.logRetentionDays,
      previewsEnabled: applications.previewsEnabled,
      previewDomain: applications.previewDomain,
      deployKeyEncrypted: applications.deployKeyEncrypted,
    })
    .from(applications)
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(applications.id, applicationId))
    .limit(1);
  return row ?? null;
}

export async function findPreviewApplication(
  db: Database,
  parentId: string,
  number: number,
): Promise<{ id: string; slug: string; environmentId: string; gitBranch: string } | null> {
  const [row] = await db
    .select({
      id: applications.id,
      slug: applications.slug,
      environmentId: applications.environmentId,
      gitBranch: applications.gitBranch,
    })
    .from(applications)
    .where(and(eq(applications.previewParentId, parentId), eq(applications.previewNumber, number)))
    .limit(1);
  return row ?? null;
}

export async function updatePreviewBranch(
  db: Database,
  applicationId: string,
  branch: string,
): Promise<void> {
  await db
    .update(applications)
    .set({ gitBranch: branch, updatedAt: new Date() })
    .where(eq(applications.id, applicationId));
}

export type PreviewApplicationSummary = {
  id: string;
  name: string;
  slug: string;
  gitBranch: string;
  previewNumber: number | null;
  createdAt: Date;
};

/** The preview applications of one parent, ordered by pull request number. */
export async function selectPreviewApplications(
  db: Database,
  organizationId: string,
  parentId: string,
): Promise<PreviewApplicationSummary[]> {
  return db
    .select({
      id: applications.id,
      name: applications.name,
      slug: applications.slug,
      gitBranch: applications.gitBranch,
      previewNumber: applications.previewNumber,
      createdAt: applications.createdAt,
    })
    .from(applications)
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(
      and(eq(applications.previewParentId, parentId), eq(projects.organizationId, organizationId)),
    )
    .orderBy(asc(applications.previewNumber), asc(applications.createdAt));
}

/** The preview applications a parent owns, for cleanup before the parent row goes. */
export async function selectPreviewChildIds(db: Database, parentId: string): Promise<string[]> {
  const rows = await db
    .select({ id: applications.id })
    .from(applications)
    .where(eq(applications.previewParentId, parentId));
  return rows.map((row) => row.id);
}
