import { and, asc, desc, eq, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import type { Database } from "./client";
import {
  type ApplicationBackupFolder,
  applicationBackups,
  applications,
  environments,
  projects,
  servers,
} from "./schema";

export type ApplicationBackupSummary = {
  id: string;
  applicationId: string;
  status: (typeof applicationBackups.$inferSelect)["status"];
  destination: (typeof applicationBackups.$inferSelect)["destination"];
  sizeBytes: number | null;
  verifiedAt: Date | null;
  restoreState: string | null;
  restoredAt: Date | null;
  restoreNote: string | null;
  drillState: string | null;
  drilledAt: Date | null;
  drillNote: string | null;
  error: string | null;
  createdAt: Date;
};

export type ApplicationBackupJobRow = {
  id: string;
  applicationId: string;
  applicationName: string;
  organizationId: string;
  /** The environment holding the application and its managed databases. */
  environmentId: string;
  /** Where the application runs; null is this machine. */
  serverId: string | null;
  /** Its name, for a drill that says where it restored. */
  serverName: string | null;
  /** The image the application runs; without it the drill cannot recreate it. */
  dockerImage: string | null;
  replicas: number;
  /** Host bind mounts, which are not part of the backup and cannot be recreated. */
  volumes: { source: string; target: string }[] | null;
  registryUsername: string | null;
  registryTokenEncrypted: string | null;
  registryHost: string | null;
  /** The folders the application keeps today. */
  dataPaths: string[] | null;
  status: (typeof applicationBackups.$inferSelect)["status"];
  destination: (typeof applicationBackups.$inferSelect)["destination"];
  storagePath: string | null;
  folders: ApplicationBackupFolder[] | null;
  restoreState: string | null;
  restoreNote: string | null;
  drillState: string | null;
  drilledAt: Date | null;
  drillNote: string | null;
  /** The host the last drill ran on: a server id, or "host" for this machine. */
  drillServerId: string | null;
};

const summary = {
  id: applicationBackups.id,
  applicationId: applicationBackups.applicationId,
  status: applicationBackups.status,
  destination: applicationBackups.destination,
  sizeBytes: applicationBackups.sizeBytes,
  verifiedAt: applicationBackups.verifiedAt,
  restoreState: applicationBackups.restoreState,
  restoredAt: applicationBackups.restoredAt,
  restoreNote: applicationBackups.restoreNote,
  drillState: applicationBackups.drillState,
  drilledAt: applicationBackups.drilledAt,
  drillNote: applicationBackups.drillNote,
  error: applicationBackups.error,
  createdAt: applicationBackups.createdAt,
};

/** The newest data backup for each application of one organization. */
export async function selectLatestApplicationBackups(
  db: Database,
  organizationId: string,
): Promise<ApplicationBackupSummary[]> {
  return db
    .selectDistinctOn([applicationBackups.applicationId], summary)
    .from(applicationBackups)
    .innerJoin(applications, eq(applicationBackups.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(
      applicationBackups.applicationId,
      desc(applicationBackups.createdAt),
      desc(applicationBackups.id),
    );
}

export function selectApplicationBackups(
  db: Database,
  organizationId: string,
  applicationId: string,
  limit: number,
  offset: number,
): Promise<ApplicationBackupSummary[]> {
  return db
    .select(summary)
    .from(applicationBackups)
    .innerJoin(applications, eq(applicationBackups.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(applicationBackups.applicationId, applicationId),
      ),
    )
    .orderBy(desc(applicationBackups.createdAt), desc(applicationBackups.id))
    .limit(limit)
    .offset(offset);
}

export async function insertApplicationBackup(
  db: Database,
  applicationId: string,
  id: string,
): Promise<void> {
  await db.insert(applicationBackups).values({ id, applicationId, destination: "local" });
}

export async function updateApplicationBackup(
  db: Database,
  id: string,
  patch: {
    status?: ApplicationBackupSummary["status"];
    destination?: ApplicationBackupSummary["destination"];
    storagePath?: string;
    sizeBytes?: number;
    folders?: ApplicationBackupFolder[];
    verifiedAt?: Date;
    restoreState?: string;
    restoredAt?: Date;
    restoreNote?: string;
    drillState?: string;
    drilledAt?: Date;
    drillNote?: string;
    drillServerId?: string;
    error?: string;
    startedAt?: Date;
    finishedAt?: Date;
  },
): Promise<void> {
  await db.update(applicationBackups).set(patch).where(eq(applicationBackups.id, id));
}

export async function selectApplicationBackupJob(
  db: Database,
  backupId: string,
): Promise<ApplicationBackupJobRow | null> {
  const [row] = await db
    .select({
      id: applicationBackups.id,
      applicationId: applications.id,
      applicationName: applications.name,
      organizationId: projects.organizationId,
      environmentId: applications.environmentId,
      serverId: applications.serverId,
      serverName: servers.name,
      dockerImage: applications.dockerImage,
      replicas: applications.replicas,
      volumes: applications.volumes,
      registryUsername: applications.registryUsername,
      registryTokenEncrypted: applications.registryTokenEncrypted,
      registryHost: applications.registryHost,
      dataPaths: applications.dataPaths,
      status: applicationBackups.status,
      destination: applicationBackups.destination,
      storagePath: applicationBackups.storagePath,
      folders: applicationBackups.folders,
      restoreState: applicationBackups.restoreState,
      restoreNote: applicationBackups.restoreNote,
      drillState: applicationBackups.drillState,
      drilledAt: applicationBackups.drilledAt,
      drillNote: applicationBackups.drillNote,
      drillServerId: applicationBackups.drillServerId,
    })
    .from(applicationBackups)
    .innerJoin(applications, eq(applicationBackups.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .leftJoin(servers, eq(applications.serverId, servers.id))
    .where(eq(applicationBackups.id, backupId))
    .limit(1);
  return row ?? null;
}

/**
 * The oldest finished backup that has only ever been drilled on its own server
 * (or not at all), and is old enough to be worth taking a host away for. A
 * backup drilled elsewhere has already been proved restorable there.
 */
const CROSS_HOST_DRILL_MIN_AGE_MS = 24 * 3_600_000;
/** How long a cross-host drill is still the answer to "can this be restored elsewhere?". */
const CROSS_HOST_RECHECK_MS = 90 * 24 * 3_600_000;

export async function selectCrossHostDrillCandidate(
  db: Database,
  now: Date,
): Promise<{ id: string; applicationId: string; serverId: string | null } | null> {
  const [row] = await db
    .select({
      id: applicationBackups.id,
      applicationId: applicationBackups.applicationId,
      serverId: applications.serverId,
    })
    .from(applicationBackups)
    .innerJoin(applications, eq(applicationBackups.applicationId, applications.id))
    .where(
      and(
        eq(applicationBackups.status, "succeeded"),
        isNotNull(applicationBackups.storagePath),
        isNotNull(applicationBackups.folders),
        or(isNull(applicationBackups.drillState), ne(applicationBackups.drillState, "queued")),
        or(isNull(applicationBackups.drillState), ne(applicationBackups.drillState, "running")),
        or(
          isNull(applicationBackups.drillServerId),
          eq(applicationBackups.drillServerId, applications.serverId),
          lt(applicationBackups.drilledAt, new Date(now.getTime() - CROSS_HOST_RECHECK_MS)),
        ),
        lt(applicationBackups.createdAt, new Date(now.getTime() - CROSS_HOST_DRILL_MIN_AGE_MS)),
      ),
    )
    .orderBy(asc(applicationBackups.createdAt))
    .limit(1);
  return row ?? null;
}

/** Moves a backup to a running drill; false when another worker holds it. */
export async function claimApplicationBackupDrill(db: Database, id: string): Promise<boolean> {
  const rows = await db
    .update(applicationBackups)
    .set({ drillState: "running", drilledAt: new Date() })
    .where(
      and(
        eq(applicationBackups.id, id),
        or(isNull(applicationBackups.drillState), ne(applicationBackups.drillState, "running")),
      ),
    )
    .returning({ id: applicationBackups.id });
  return rows.length > 0;
}

/** Every archive recorded for an application, so its removal can delete the files. */
export async function selectApplicationBackupFiles(
  db: Database,
  applicationId: string,
): Promise<
  {
    id: string;
    destination: (typeof applicationBackups.$inferSelect)["destination"];
    storagePath: string | null;
  }[]
> {
  return db
    .select({
      id: applicationBackups.id,
      destination: applicationBackups.destination,
      storagePath: applicationBackups.storagePath,
    })
    .from(applicationBackups)
    .where(eq(applicationBackups.applicationId, applicationId));
}

/** Backups left behind by a worker that died. */
export async function selectStaleApplicationBackups(
  db: Database,
  status: "scheduled" | "running",
  before: Date,
): Promise<{ id: string }[]> {
  const ageColumn =
    status === "running" ? applicationBackups.startedAt : applicationBackups.createdAt;
  return db
    .select({ id: applicationBackups.id })
    .from(applicationBackups)
    .where(and(eq(applicationBackups.status, status), lt(ageColumn, before)))
    .limit(100);
}

export type ScheduledApplication = {
  id: string;
  name: string;
  dataPaths: string[] | null;
  intervalHours: number | null;
  retentionDays: number | null;
  lastBackupAt: Date | null;
  organizationId: string;
};

/** Applications that want automatic data backups. */
export async function selectScheduledApplications(db: Database): Promise<ScheduledApplication[]> {
  return db
    .select({
      id: applications.id,
      name: applications.name,
      dataPaths: applications.dataPaths,
      intervalHours: applications.backupIntervalHours,
      retentionDays: applications.backupRetentionDays,
      lastBackupAt: applications.lastBackupAt,
      organizationId: projects.organizationId,
    })
    .from(applications)
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(isNotNull(applications.backupIntervalHours), isNotNull(applications.dataPaths)));
}

export async function setApplicationBackupSchedule(
  db: Database,
  applicationId: string,
  patch: { intervalHours: number | null; retentionDays: number | null },
): Promise<void> {
  await db
    .update(applications)
    .set({
      backupIntervalHours: patch.intervalHours,
      backupRetentionDays: patch.retentionDays,
      updatedAt: new Date(),
    })
    .where(eq(applications.id, applicationId));
}

/** Records that a backup was enqueued, so the next run waits a full interval. */
export async function markApplicationBackupEnqueued(
  db: Database,
  applicationId: string,
  at: Date,
): Promise<void> {
  await db
    .update(applications)
    .set({ lastBackupAt: at, updatedAt: at })
    .where(eq(applications.id, applicationId));
}

export type ApplicationBackupFileRow = {
  id: string;
  createdAt: Date;
  destination: (typeof applicationBackups.$inferSelect)["destination"];
  storagePath: string | null;
};

/** Successful data backups of one application older than the cutoff, newest first. */
export async function selectApplicationBackupsCreatedBefore(
  db: Database,
  applicationId: string,
  cutoff: Date,
): Promise<ApplicationBackupFileRow[]> {
  return db
    .select({
      id: applicationBackups.id,
      createdAt: applicationBackups.createdAt,
      destination: applicationBackups.destination,
      storagePath: applicationBackups.storagePath,
    })
    .from(applicationBackups)
    .where(
      and(
        eq(applicationBackups.applicationId, applicationId),
        eq(applicationBackups.status, "succeeded"),
        lt(applicationBackups.createdAt, cutoff),
      ),
    )
    .orderBy(desc(applicationBackups.createdAt));
}

export async function selectNewestSuccessfulApplicationBackupId(
  db: Database,
  applicationId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: applicationBackups.id })
    .from(applicationBackups)
    .where(
      and(
        eq(applicationBackups.applicationId, applicationId),
        eq(applicationBackups.status, "succeeded"),
      ),
    )
    .orderBy(desc(applicationBackups.createdAt))
    .limit(1);
  return row?.id ?? null;
}

export async function deleteApplicationBackupRecord(db: Database, id: string): Promise<void> {
  await db.delete(applicationBackups).where(eq(applicationBackups.id, id));
}

/** Whether the application has a deployment queued or in flight. */
export async function applicationHasActiveDeployment(
  db: Database,
  applicationId: string,
): Promise<boolean> {
  const rows = await db.$client`
    select id from "deployment"
    where application_id = ${applicationId}
      and status in ('queued', 'building', 'deploying', 'healthcheck')
    limit 1
  `;
  return rows.length > 0;
}
