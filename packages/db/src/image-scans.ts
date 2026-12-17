import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { Database } from "./client";
import {
  applications,
  deployments,
  environments,
  type ImageScanFinding,
  imageScans,
  projects,
} from "./schema";

export type { ImageScanFinding };

export type ImageScanSummary = {
  id: string;
  applicationId: string;
  imageTag: string;
  status: string;
  critical: number;
  high: number;
  medium: number;
  low: number;
  unknown: number;
  total: number;
  fixable: number;
  findings: ImageScanFinding[] | null;
  error: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
};

const scanColumns = {
  id: imageScans.id,
  applicationId: imageScans.applicationId,
  imageTag: imageScans.imageTag,
  status: imageScans.status,
  critical: imageScans.critical,
  high: imageScans.high,
  medium: imageScans.medium,
  low: imageScans.low,
  unknown: imageScans.unknown,
  total: imageScans.total,
  fixable: imageScans.fixable,
  findings: imageScans.findings,
  error: imageScans.error,
  startedAt: imageScans.startedAt,
  finishedAt: imageScans.finishedAt,
  createdAt: imageScans.createdAt,
};

export async function insertImageScan(
  db: Database,
  values: { id: string; applicationId: string; imageTag: string },
): Promise<void> {
  await db.insert(imageScans).values(values);
}

export async function updateImageScan(
  db: Database,
  id: string,
  patch: Partial<Omit<ImageScanSummary, "id" | "applicationId" | "createdAt">>,
): Promise<void> {
  await db.update(imageScans).set(patch).where(eq(imageScans.id, id));
}

/** Scans of one application, newest first, scoped by its organization. */
export async function selectImageScans(
  db: Database,
  organizationId: string,
  applicationId: string,
  limit = 5,
): Promise<ImageScanSummary[]> {
  return db
    .select(scanColumns)
    .from(imageScans)
    .innerJoin(applications, eq(imageScans.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(
      and(eq(projects.organizationId, organizationId), eq(imageScans.applicationId, applicationId)),
    )
    .orderBy(desc(imageScans.createdAt), desc(imageScans.id))
    .limit(limit);
}

export type ImageScanJobRow = {
  id: string;
  applicationId: string;
  applicationName: string;
  organizationId: string;
  serverId: string | null;
  imageTag: string;
  status: string;
};

export async function selectImageScanJob(
  db: Database,
  scanId: string,
): Promise<ImageScanJobRow | null> {
  const [row] = await db
    .select({
      id: imageScans.id,
      applicationId: imageScans.applicationId,
      applicationName: applications.name,
      organizationId: projects.organizationId,
      serverId: applications.serverId,
      imageTag: imageScans.imageTag,
      status: imageScans.status,
    })
    .from(imageScans)
    .innerJoin(applications, eq(imageScans.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(imageScans.id, scanId))
    .limit(1);
  return row ?? null;
}

/** The newest image tag a deployment produced for this application. */
export async function selectLatestDeploymentImage(
  db: Database,
  organizationId: string,
  applicationId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ imageTag: deployments.imageTag })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(deployments.applicationId, applicationId),
        isNotNull(deployments.imageTag),
      ),
    )
    .orderBy(desc(deployments.createdAt), desc(deployments.id))
    .limit(1);
  return row?.imageTag ?? null;
}

/** The scan setting and image of one deployment, for automatic post-deploy scans. */
export async function selectAutoScanTarget(
  db: Database,
  deploymentId: string,
): Promise<{ applicationId: string; imageTag: string; scanOnDeploy: boolean } | null> {
  const [row] = await db
    .select({
      applicationId: deployments.applicationId,
      imageTag: deployments.imageTag,
      scanOnDeploy: applications.scanOnDeploy,
    })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .where(eq(deployments.id, deploymentId))
    .limit(1);
  if (!row?.imageTag) return null;
  return {
    applicationId: row.applicationId,
    imageTag: row.imageTag,
    scanOnDeploy: row.scanOnDeploy,
  };
}
