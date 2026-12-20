import { randomUUID } from "node:crypto";
import {
  and,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "./client";
import { type ChannelListener, listenToChannel } from "./listen";
import {
  applications,
  deploymentAttempts,
  deploymentServices,
  deploymentSteps,
  deployments,
  environments,
  projects,
  servers,
} from "./schema";

export type DeploymentStatus = (typeof deployments.$inferSelect)["status"];

export type DeploymentSummary = {
  id: string;
  applicationId: string;
  applicationName: string;
  projectName: string;
  environmentSlug: string;
  status: DeploymentStatus;
  commitSha: string | null;
  imageTag: string | null;
  containerId: string | null;
  rollbackOfId: string | null;
  error: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  /** The host this deployment ran on; null means this machine. */
  serverId: string | null;
  serverName: string | null;
};

export type DeploymentDetails = DeploymentSummary & { log: string | null };

export type DeploymentFilters = {
  applicationId?: string;
  environment?: string;
  status?: DeploymentStatus;
  serverId?: string;
};

const deploymentColumns = {
  id: deployments.id,
  applicationId: deployments.applicationId,
  applicationName: applications.name,
  projectName: projects.name,
  environmentSlug: environments.slug,
  status: deployments.status,
  commitSha: deployments.commitSha,
  imageTag: deployments.imageTag,
  containerId: deployments.containerId,
  rollbackOfId: deployments.rollbackOfId,
  error: deployments.error,
  startedAt: deployments.startedAt,
  finishedAt: deployments.finishedAt,
  createdAt: deployments.createdAt,
  serverId: deployments.serverId,
  serverName: servers.name,
};

export type DeploymentTarget = {
  deploymentId: string;
  applicationId: string;
  applicationName: string;
  applicationSlug: string;
  environmentId: string;
  sourceType: (typeof applications.$inferSelect)["sourceType"];
  kind: (typeof applications.$inferSelect)["kind"];
  volumes: (typeof applications.$inferSelect)["volumes"];
  dataPaths: (typeof applications.$inferSelect)["dataPaths"];
  memoryMb: number;
  cpuMillis: number;
  gitUrl: string | null;
  gitBranch: string;
  dockerImage: string | null;
  registryHost: string | null;
  registryUsername: string | null;
  registryTokenEncrypted: string | null;
  buildType: (typeof applications.$inferSelect)["buildType"];
  port: number;
  healthcheckPath: string;
  /** Set when a rollback already chose the image this deployment must run. */
  presetImage: string | null;
  deployKeyEncrypted: string | null;
  /**
   * The host this deployment was queued for, copied from the application when
   * its row was created. Null means this machine. Rows created before the
   * column existed fall back to `applicationServerId`.
   */
  deploymentServerId: string | null;
  applicationServerId: string | null;
  /** The host the deployment being rolled back ran on, when this is one. */
  rollbackServerId: string | null;
  rollbackOfId: string | null;
};

/** Deployment history for one organization, newest first. */
export async function selectDeployments(
  db: Database,
  organizationId: string,
  limit = 50,
  {
    applicationId,
    environment,
    status,
    serverId,
    offset = 0,
  }: DeploymentFilters & { offset?: number } = {},
): Promise<DeploymentSummary[]> {
  return db
    .select(deploymentColumns)
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .leftJoin(servers, eq(deployments.serverId, servers.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        applicationId ? eq(deployments.applicationId, applicationId) : undefined,
        environment ? eq(environments.slug, environment) : undefined,
        status ? eq(deployments.status, status) : undefined,
        serverId ? eq(deployments.serverId, serverId) : undefined,
      ),
    )
    .orderBy(desc(deployments.createdAt), desc(deployments.id))
    .limit(limit)
    .offset(offset);
}

export type LatestDeployment = {
  id: string;
  applicationId: string;
  status: DeploymentStatus;
  createdAt: Date;
  finishedAt: Date | null;
};

/**
 * The newest deployment of every application, or the newest one in a given
 * state: after a failure the one that is running is not the last attempt.
 */
export function selectLatestDeployments(
  db: Database,
  organizationId: string,
  status?: DeploymentStatus,
): Promise<LatestDeployment[]> {
  return db
    .selectDistinctOn([deployments.applicationId], {
      id: deployments.id,
      applicationId: deployments.applicationId,
      status: deployments.status,
      createdAt: deployments.createdAt,
      finishedAt: deployments.finishedAt,
    })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        status ? eq(deployments.status, status) : undefined,
      ),
    )
    .orderBy(deployments.applicationId, desc(deployments.createdAt), desc(deployments.id));
}

export async function selectDeploymentDetails(
  db: Database,
  organizationId: string,
  id: string,
): Promise<DeploymentDetails | null> {
  const [row] = await db
    .select({ ...deploymentColumns, log: deployments.log })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .leftJoin(servers, eq(deployments.serverId, servers.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(projects.organizationId, organizationId), eq(deployments.id, id)))
    .limit(1);
  return row ?? null;
}

/**
 * Confirms the application belongs to the organization before a deployment is
 * queued for it. The organization comes from the session, never the request.
 */
export async function applicationInOrganization(
  db: Database,
  organizationId: string,
  applicationId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: applications.id })
    .from(applications)
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(applications.id, applicationId), eq(projects.organizationId, organizationId)))
    .limit(1);
  return Boolean(row);
}

export async function insertDeployment(
  db: Database,
  input: {
    id: string;
    applicationId: string;
    imageTag?: string;
    rollbackOfId?: string;
    /** The host the deployment runs on; null means this machine. */
    serverId?: string | null;
    /** The first line of its log, when somebody other than a person asked. */
    log?: string;
  },
): Promise<void> {
  await db.insert(deployments).values(input);
}

/**
 * Moves a deployment from one state to the next, but only from the state the
 * caller believes it is in. Two workers racing for one job, or a worker that
 * restarts mid-deploy, cannot apply a transition twice.
 */
export async function transitionDeployment(
  db: Database,
  id: string,
  from: DeploymentStatus[],
  to: DeploymentStatus,
  patch: { error?: string; startedAt?: Date; finishedAt?: Date } = {},
): Promise<boolean> {
  const rows = await db
    .update(deployments)
    .set({ status: to, ...patch })
    .where(and(eq(deployments.id, id), inArray(deployments.status, from)))
    .returning({ id: deployments.id });
  return rows.length > 0;
}

export async function setDeploymentSource(
  db: Database,
  id: string,
  source: { commitSha?: string; imageTag?: string },
): Promise<void> {
  await db.update(deployments).set(source).where(eq(deployments.id, id));
}

export async function setDeploymentRuntime(
  db: Database,
  id: string,
  runtime: { containerId?: string; imageTag?: string; hostPort?: number },
): Promise<void> {
  await db.update(deployments).set(runtime).where(eq(deployments.id, id));
}

/** What the worker needs to run a deployment, independent of any organization. */
export async function selectDeploymentTarget(
  db: Database,
  deploymentId: string,
): Promise<DeploymentTarget | null> {
  // The rollback source is the deployment whose image this run reuses; its
  // server is where that image exists. A self-join keeps it to one query.
  const rollback = alias(deployments, "rollback_deployment");
  const [row] = await db
    .select({
      deploymentId: deployments.id,
      applicationId: applications.id,
      applicationName: applications.name,
      applicationSlug: applications.slug,
      environmentId: applications.environmentId,
      sourceType: applications.sourceType,
      kind: applications.kind,
      volumes: applications.volumes,
      dataPaths: applications.dataPaths,
      memoryMb: applications.memoryMb,
      cpuMillis: applications.cpuMillis,
      gitUrl: applications.gitUrl,
      gitBranch: applications.gitBranch,
      dockerImage: applications.dockerImage,
      registryHost: applications.registryHost,
      registryUsername: applications.registryUsername,
      registryTokenEncrypted: applications.registryTokenEncrypted,
      buildType: applications.buildType,
      port: applications.port,
      healthcheckPath: applications.healthcheckPath,
      presetImage: deployments.imageTag,
      deployKeyEncrypted: applications.deployKeyEncrypted,
      deploymentServerId: deployments.serverId,
      applicationServerId: applications.serverId,
      rollbackServerId: rollback.serverId,
      rollbackOfId: deployments.rollbackOfId,
    })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .leftJoin(rollback, eq(deployments.rollbackOfId, rollback.id))
    .where(eq(deployments.id, deploymentId))
    .limit(1);
  return row ?? null;
}

/**
 * The deployment whose containers serve an application, apart from the one being
 * run: the newest that reached `running`, as the route table reads it.
 */
export async function selectServingDeployment(
  db: Database,
  applicationId: string,
  exceptId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: deployments.id })
    .from(deployments)
    .where(
      and(
        eq(deployments.applicationId, applicationId),
        eq(deployments.status, "running"),
        ne(deployments.id, exceptId),
      ),
    )
    .orderBy(desc(deployments.finishedAt))
    .limit(1);
  return row?.id ?? null;
}

/** What every deployment of an application ran, for deciding which images to keep. */
export async function selectDeployedImages(
  db: Database,
  applicationId: string,
): Promise<
  {
    deploymentId: string;
    status: DeploymentStatus;
    imageTag: string | null;
    finishedAt: Date | null;
  }[]
> {
  return db
    .select({
      deploymentId: deployments.id,
      status: deployments.status,
      imageTag: deployments.imageTag,
      finishedAt: deployments.finishedAt,
    })
    .from(deployments)
    .where(eq(deployments.applicationId, applicationId));
}

export type RollbackCandidate = {
  applicationId: string;
  deploymentId: string;
  imageTag: string;
  finishedAt: Date | null;
  /** Where the image exists: a rollback has to run on that host. */
  serverId: string | null;
};

/**
 * The deployments a rollback can return to: the ones that reached `running` and
 * recorded the image that was actually served. One per application — the newest.
 */
export async function selectRollbackCandidates(
  db: Database,
  organizationId: string,
): Promise<RollbackCandidate[]> {
  const rows = await db
    .select({
      applicationId: deployments.applicationId,
      deploymentId: deployments.id,
      imageTag: deployments.imageTag,
      finishedAt: deployments.finishedAt,
      serverId: deployments.serverId,
    })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(deployments.status, "running"),
        isNotNull(deployments.imageTag),
      ),
    )
    .orderBy(desc(deployments.finishedAt));

  // Newest first. The candidate is the newest deployment that ran a different
  // image than the one serving now — going back one version, not re-running the
  // version that just succeeded. With a single image, that image is the answer:
  // it restarts an application whose container is gone.
  const byApplication = new Map<string, RollbackCandidate[]>();
  for (const row of rows) {
    if (!row.imageTag) continue;
    const list = byApplication.get(row.applicationId) ?? [];
    list.push({ ...row, imageTag: row.imageTag });
    byApplication.set(row.applicationId, list);
  }

  const candidates: RollbackCandidate[] = [];
  for (const list of byApplication.values()) {
    const current = list[0] as RollbackCandidate;
    const previous = list.find((entry) => entry.imageTag !== current.imageTag) ?? current;
    candidates.push(previous);
  }
  return candidates;
}

export async function selectRollbackCandidate(
  db: Database,
  organizationId: string,
  applicationId: string,
): Promise<RollbackCandidate | null> {
  const candidates = await selectRollbackCandidates(db, organizationId);
  return candidates.find((candidate) => candidate.applicationId === applicationId) ?? null;
}

/** Appends one line to the deployment's log, keeping the newest 4000 lines. */
/**
 * Records that one step of a deployment finished (or failed). The row is the
 * only thing a retried job trusts: it says what not to do again.
 */
export async function recordStep(
  db: Database,
  deploymentId: string,
  name: "image" | "container" | "health" | "swap",
  status: "pending" | "done" | "failed",
  patch: { error?: string } = {},
): Promise<void> {
  const now = new Date();
  await db
    .insert(deploymentSteps)
    .values({
      id: `${deploymentId}:${name}`,
      deploymentId,
      name,
      status,
      startedAt: status === "pending" ? now : undefined,
      finishedAt: status === "pending" ? undefined : now,
      error: patch.error,
    })
    .onConflictDoUpdate({
      target: [deploymentSteps.id],
      set: {
        status,
        finishedAt: status === "pending" ? null : now,
        ...(patch.error ? { error: patch.error } : {}),
      },
    });
}

export async function selectSteps(
  db: Database,
  deploymentId: string,
): Promise<{ name: string; status: "pending" | "done" | "failed" }[]> {
  return db
    .select({ name: deploymentSteps.name, status: deploymentSteps.status })
    .from(deploymentSteps)
    .where(eq(deploymentSteps.deploymentId, deploymentId));
}

export type DeploymentServiceStatus = (typeof deploymentServices.$inferSelect)["status"];

export type DeploymentServiceRow = {
  service: string;
  containerId: string | null;
  status: DeploymentServiceStatus;
  healthcheckUrl: string | null;
  error: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
};

/** A service in one of these has stopped moving; anything else is still on its way. */
const FINISHED_SERVICE_STATUSES: DeploymentServiceStatus[] = ["healthy", "failed", "stopped"];

/** One row per (deployment, service): the pair is the id, so a retry updates it. */
function serviceRowId(deploymentId: string, service: string): string {
  return `${deploymentId}:${service}`;
}

/**
 * Writes the plan of a Compose deployment: one `pending` row per service, before
 * any container exists. A retried plan keeps the rows it already has, so a
 * resumed deployment does not lose the progress it recorded.
 */
export async function insertDeploymentServices(
  db: Database,
  deploymentId: string,
  services: { service: string; healthcheckUrl?: string | null }[],
): Promise<void> {
  if (services.length === 0) return;
  await db
    .insert(deploymentServices)
    .values(
      services.map((entry) => ({
        id: serviceRowId(deploymentId, entry.service),
        deploymentId,
        service: entry.service,
        healthcheckUrl: entry.healthcheckUrl ?? null,
      })),
    )
    .onConflictDoNothing();
}

/**
 * Records where one service of a stack is. Like `recordStep` the row is keyed by
 * the pair it describes, so a retried start or health check updates the row the
 * plan created instead of inserting a second one.
 */
export async function recordDeploymentService(
  db: Database,
  deploymentId: string,
  service: string,
  status: DeploymentServiceStatus,
  patch: {
    containerId?: string | null;
    healthcheckUrl?: string | null;
    error?: string | null;
    startedAt?: Date;
    finishedAt?: Date;
  } = {},
): Promise<void> {
  const now = new Date();
  const finished = FINISHED_SERVICE_STATUSES.includes(status);
  const finishedAt = patch.finishedAt ?? (finished ? now : null);
  // A planned row has no start yet; the first transition away from pending stamps it.
  const startedAt = patch.startedAt ?? (status === "pending" ? null : now);

  await db
    .insert(deploymentServices)
    .values({
      id: serviceRowId(deploymentId, service),
      deploymentId,
      service,
      status,
      containerId: patch.containerId ?? null,
      healthcheckUrl: patch.healthcheckUrl ?? null,
      error: patch.error ?? null,
      startedAt,
      finishedAt,
    })
    .onConflictDoUpdate({
      target: deploymentServices.id,
      set: {
        status,
        containerId: patch.containerId === undefined ? undefined : patch.containerId,
        healthcheckUrl: patch.healthcheckUrl === undefined ? undefined : patch.healthcheckUrl,
        error: patch.error ?? null,
        // Keep the first start time when the row already has one.
        startedAt:
          patch.startedAt ??
          (status === "pending"
            ? undefined
            : sql`coalesce(${deploymentServices.startedAt}, ${now.toISOString()}::timestamptz)`),
        finishedAt,
      },
    });
}

/** The services of one deployment, in name order: what the panel lists. */
export async function selectDeploymentServices(
  db: Database,
  deploymentId: string,
): Promise<DeploymentServiceRow[]> {
  return db
    .select({
      service: deploymentServices.service,
      containerId: deploymentServices.containerId,
      status: deploymentServices.status,
      healthcheckUrl: deploymentServices.healthcheckUrl,
      error: deploymentServices.error,
      startedAt: deploymentServices.startedAt,
      finishedAt: deploymentServices.finishedAt,
    })
    .from(deploymentServices)
    .where(eq(deploymentServices.deploymentId, deploymentId))
    .orderBy(deploymentServices.service);
}

/**
 * Deployments that started and never finished: the worker died, the container
 * was restarted, the machine rebooted. The reconciler puts them back on the
 * queue with `resume`, and each one picks up at its own first unfinished step.
 */
export async function selectInFlightDeployments(db: Database): Promise<string[]> {
  const rows = await db
    .select({ id: deployments.id })
    .from(deployments)
    .where(inArray(deployments.status, ["building", "deploying", "healthcheck"]))
    .orderBy(deployments.createdAt);
  return rows.map((row) => row.id);
}

/** Deployments that are queued or running for every application of an org. */
export async function countInFlightDeployments(
  db: Database,
  organizationId: string,
): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        inArray(deployments.status, ["queued", "building", "deploying", "healthcheck"]),
      ),
    );
  return Number(row?.value ?? 0);
}

/** Applications whose deployment is still in flight. */
export async function selectInFlightApplicationIds(db: Database): Promise<Set<string>> {
  const rows = await db
    .selectDistinct({ applicationId: deployments.applicationId })
    .from(deployments)
    .where(inArray(deployments.status, ["building", "deploying", "healthcheck"]));
  return new Set(rows.map((row) => row.applicationId));
}

export async function appendDeploymentLog(db: Database, id: string, line: string): Promise<void> {
  const stamp = new Date().toISOString().slice(11, 19);
  await db.execute(sql`
    update ${deployments}
    set log = coalesce(log, '') || ${`[${stamp}] ${line}\n`}
    where id = ${id}
  `);
  // LISTEN/NOTIFY is the transport for the live view; the payload is only the
  // id, so a line of any length stays under the notification limits.
  await db.execute(sql`select pg_notify('deployment_log', ${id})`);
}

export async function selectDeploymentLog(db: Database, id: string): Promise<string | null> {
  const [row] = await db
    .select({ log: deployments.log })
    .from(deployments)
    .where(eq(deployments.id, id))
    .limit(1);
  return row?.log ?? null;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

export type DeploymentLogMatch = {
  id: string;
  applicationId: string;
  applicationName: string;
  status: DeploymentStatus;
  startedAt: Date | null;
  createdAt: Date;
  snippet: string;
};

/**
 * Searches stored deployment logs of one organization. The snippet is cut in
 * SQL around the first match (or the tail when there is no query), so a large
 * log is never loaded whole just to show a few lines.
 */
export async function searchDeploymentLogs(
  db: Database,
  organizationId: string,
  options: { query?: string; applicationId?: string; limit?: number } = {},
): Promise<DeploymentLogMatch[]> {
  const query = (options.query ?? "").trim().slice(0, 200);
  const conditions = [
    eq(projects.organizationId, organizationId),
    isNotNull(deployments.log),
    sql`length(${deployments.log}) > 0`,
  ];
  if (options.applicationId) {
    conditions.push(eq(deployments.applicationId, options.applicationId));
  }
  if (query) {
    conditions.push(ilike(deployments.log, `%${escapeLike(query)}%`));
  }
  const snippet = query
    ? sql<string>`substring(${deployments.log} from greatest(1, strpos(lower(${deployments.log}), lower(${query})) - 200) for 700)`
    : sql<string>`right(${deployments.log}, 700)`;
  const rows = await db
    .select({
      id: deployments.id,
      applicationId: deployments.applicationId,
      applicationName: applications.name,
      status: deployments.status,
      startedAt: deployments.startedAt,
      createdAt: deployments.createdAt,
      snippet,
    })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(...conditions))
    .orderBy(desc(deployments.createdAt), desc(deployments.id))
    .limit(Math.min(Math.max(options.limit ?? 50, 1), 100));
  return rows;
}

/**
 * Clears deployment logs whose application's retention window has passed. The
 * deployment rows and their steps stay; only the recorded output goes. Zero
 * days means keep. Returns how many rows were pruned.
 */
export async function pruneExpiredDeploymentLogs(db: Database, now = new Date()): Promise<number> {
  const pruned = await db
    .update(deployments)
    .set({ log: null, logPath: null })
    .from(applications)
    .where(
      and(
        eq(deployments.applicationId, applications.id),
        gt(applications.logRetentionDays, 0),
        lt(
          deployments.createdAt,
          // Untyped, Postgres reads the parameter as an interval and refuses the comparison.
          sql`${now.toISOString()}::timestamptz - make_interval(days => ${applications.logRetentionDays})`,
        ),
        or(isNotNull(deployments.log), isNotNull(deployments.logPath)),
      ),
    )
    .returning({ id: deployments.id });
  return pruned.length;
}

/** The container a running deployment published, for the live log view. */
export async function selectDeploymentContainer(
  db: Database,
  deploymentId: string,
): Promise<{ deploymentId: string; containerId: string | null; status: DeploymentStatus } | null> {
  const [row] = await db
    .select({
      deploymentId: deployments.id,
      containerId: deployments.containerId,
      status: deployments.status,
    })
    .from(deployments)
    .where(eq(deployments.id, deploymentId))
    .limit(1);
  return row ?? null;
}

/** Container id for one service of a deployment, or null. */
export async function selectDeploymentServiceContainer(
  db: Database,
  deploymentId: string,
  service: string,
): Promise<string | null> {
  const [row] = await db
    .select({ containerId: deploymentServices.containerId })
    .from(deploymentServices)
    .where(
      and(
        eq(deploymentServices.deploymentId, deploymentId),
        eq(deploymentServices.service, service),
      ),
    )
    .limit(1);
  return row?.containerId ?? null;
}

/** The newest running deployment of an application, with its container. */
export async function selectRunningContainer(
  db: Database,
  organizationId: string,
  applicationId: string,
): Promise<{ deploymentId: string; containerId: string } | null> {
  const [row] = await db
    .select({ deploymentId: deployments.id, containerId: deployments.containerId })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(
      and(
        eq(deployments.applicationId, applicationId),
        eq(deployments.status, "running"),
        eq(projects.organizationId, organizationId),
        isNotNull(deployments.containerId),
      ),
    )
    .orderBy(desc(deployments.finishedAt))
    .limit(1);
  return row?.containerId ? { deploymentId: row.deploymentId, containerId: row.containerId } : null;
}

/** True when the deployment belongs to an application in this organization. */
export async function deploymentInOrganization(
  db: Database,
  organizationId: string,
  deploymentId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: deployments.id })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(deployments.id, deploymentId), eq(projects.organizationId, organizationId)))
    .limit(1);
  return Boolean(row);
}

/** Live log notifications for one deployment. */
export function listenToDeploymentLog(
  databaseUrl: string,
  deploymentId: string,
  onLine: () => void,
): ChannelListener {
  return listenToChannel(databaseUrl, "deployment_log", (payload) => {
    if (payload === deploymentId) onLine();
  });
}

/** Container output for one deployment, published by the worker. */
export function listenToContainerLog(
  databaseUrl: string,
  streamId: string,
  onLine: (line: string) => void,
): ChannelListener {
  return listenToChannel(databaseUrl, "container_log", (payload) => {
    try {
      const message = JSON.parse(payload) as { id?: string; line?: string };
      if (message.id === streamId && typeof message.line === "string") onLine(message.line);
    } catch {
      // Anything that is not one of our messages is ignored.
    }
  });
}

export type AttemptOutcome = "success" | "failed" | "lost" | "abandoned";

/**
 * Opens an attempt and closes any previous one left open. A resumed deployment
 * must not leave two live attempts behind, or the reconciler would judge the
 * deployment by the older heartbeat.
 */
export async function startDeploymentAttempt(
  db: Database,
  deploymentId: string,
): Promise<{ id: string; attempt: number }> {
  await db
    .update(deploymentAttempts)
    .set({ finishedAt: new Date(), outcome: "abandoned" })
    .where(
      and(eq(deploymentAttempts.deploymentId, deploymentId), isNull(deploymentAttempts.finishedAt)),
    );
  const [row] = await db
    .select({ value: max(deploymentAttempts.attempt) })
    .from(deploymentAttempts)
    .where(eq(deploymentAttempts.deploymentId, deploymentId));
  const attempt = Number(row?.value ?? 0) + 1;
  const id = randomUUID();
  await db.insert(deploymentAttempts).values({ id, deploymentId, attempt });
  return { id, attempt };
}

export async function heartbeatDeploymentAttempt(
  db: Database,
  attemptId: string,
  at = new Date(),
): Promise<void> {
  await db
    .update(deploymentAttempts)
    .set({ heartbeatAt: at })
    .where(eq(deploymentAttempts.id, attemptId));
}

export async function finishDeploymentAttempt(
  db: Database,
  attemptId: string,
  outcome: AttemptOutcome,
): Promise<void> {
  await db
    .update(deploymentAttempts)
    .set({ finishedAt: new Date(), outcome })
    .where(and(eq(deploymentAttempts.id, attemptId), isNull(deploymentAttempts.finishedAt)));
}

export async function selectDeploymentStatus(
  db: Database,
  deploymentId: string,
): Promise<DeploymentStatus | null> {
  const [row] = await db
    .select({ status: deployments.status })
    .from(deployments)
    .where(eq(deployments.id, deploymentId))
    .limit(1);
  return row?.status ?? null;
}

/** Deployments still waiting for a worker after the caller's deadline. */
export async function selectQueuedDeploymentsBefore(db: Database, before: Date): Promise<string[]> {
  const rows = await db
    .select({ id: deployments.id })
    .from(deployments)
    .where(and(eq(deployments.status, "queued"), lt(deployments.createdAt, before)))
    .limit(100);
  return rows.map((row) => row.id);
}

/** In-flight deployments whose open attempt stopped sending heartbeats. */
export async function selectStaleDeployments(
  db: Database,
  heartbeatBefore: Date,
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ deploymentId: deploymentAttempts.deploymentId })
    .from(deploymentAttempts)
    .innerJoin(deployments, eq(deploymentAttempts.deploymentId, deployments.id))
    .where(
      and(
        isNull(deploymentAttempts.finishedAt),
        lt(deploymentAttempts.heartbeatAt, heartbeatBefore),
        inArray(deployments.status, ["building", "deploying", "healthcheck"]),
      ),
    );
  return rows.map((row) => row.deploymentId);
}

export async function markDeploymentAttemptsLost(
  db: Database,
  deploymentId: string,
): Promise<void> {
  await db
    .update(deploymentAttempts)
    .set({ finishedAt: new Date(), outcome: "lost" })
    .where(
      and(eq(deploymentAttempts.deploymentId, deploymentId), isNull(deploymentAttempts.finishedAt)),
    );
}
