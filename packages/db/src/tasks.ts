import { and, asc, eq, lt } from "drizzle-orm";
import type { Database } from "./client";
import { applications, applicationTasks, environments, projects } from "./schema";

export type ApplicationTaskSummary = {
  id: string;
  applicationId: string;
  name: string;
  command: string;
  schedule: string;
  enabled: boolean;
  lastRunAt: Date | null;
  lastStatus: string | null;
  lastOutput: string | null;
  lastError: string | null;
  createdAt: Date;
};

export type ApplicationTaskJobRow = {
  id: string;
  applicationId: string;
  applicationName: string;
  organizationId: string;
  serverId: string | null;
  name: string;
  command: string;
  enabled: boolean;
};

const summary = {
  id: applicationTasks.id,
  applicationId: applicationTasks.applicationId,
  name: applicationTasks.name,
  command: applicationTasks.command,
  schedule: applicationTasks.schedule,
  enabled: applicationTasks.enabled,
  lastRunAt: applicationTasks.lastRunAt,
  lastStatus: applicationTasks.lastStatus,
  lastOutput: applicationTasks.lastOutput,
  lastError: applicationTasks.lastError,
  createdAt: applicationTasks.createdAt,
};

/** Tasks of one application, scoped to the organization that owns it. */
export async function selectApplicationTasks(
  db: Database,
  organizationId: string,
  applicationId: string,
): Promise<ApplicationTaskSummary[]> {
  return db
    .select(summary)
    .from(applicationTasks)
    .innerJoin(applications, eq(applicationTasks.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(applicationTasks.applicationId, applicationId),
      ),
    )
    .orderBy(asc(applicationTasks.createdAt), asc(applicationTasks.id));
}

export async function findApplicationTask(
  db: Database,
  organizationId: string,
  taskId: string,
): Promise<ApplicationTaskSummary | null> {
  const [row] = await db
    .select(summary)
    .from(applicationTasks)
    .innerJoin(applications, eq(applicationTasks.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(eq(projects.organizationId, organizationId), eq(applicationTasks.id, taskId)))
    .limit(1);
  return row ?? null;
}

export async function insertApplicationTask(
  db: Database,
  values: typeof applicationTasks.$inferInsert,
): Promise<void> {
  await db.insert(applicationTasks).values(values);
}

export async function updateApplicationTask(
  db: Database,
  taskId: string,
  patch: {
    enabled?: boolean;
    lastEnqueuedAt?: Date;
    lastRunAt?: Date;
    lastStatus?: string;
    lastOutput?: string | null;
    lastError?: string | null;
    updatedAt?: Date;
  },
): Promise<void> {
  await db.update(applicationTasks).set(patch).where(eq(applicationTasks.id, taskId));
}

export async function deleteApplicationTask(db: Database, taskId: string): Promise<void> {
  await db.delete(applicationTasks).where(eq(applicationTasks.id, taskId));
}

export async function countApplicationTasks(db: Database, applicationId: string): Promise<number> {
  const rows = await db
    .select({ id: applicationTasks.id })
    .from(applicationTasks)
    .where(eq(applicationTasks.applicationId, applicationId));
  return rows.length;
}

export type ScheduledTask = {
  id: string;
  schedule: string;
  createdAt: Date;
  lastEnqueuedAt: Date | null;
  enabled: boolean;
};

/** Enabled tasks the scheduler decides what to do with. */
export async function selectEnabledTasks(db: Database): Promise<ScheduledTask[]> {
  return db
    .select({
      id: applicationTasks.id,
      schedule: applicationTasks.schedule,
      createdAt: applicationTasks.createdAt,
      lastEnqueuedAt: applicationTasks.lastEnqueuedAt,
      enabled: applicationTasks.enabled,
    })
    .from(applicationTasks)
    .where(eq(applicationTasks.enabled, true));
}

export async function selectApplicationTaskJob(
  db: Database,
  taskId: string,
): Promise<ApplicationTaskJobRow | null> {
  const [row] = await db
    .select({
      id: applicationTasks.id,
      applicationId: applications.id,
      applicationName: applications.name,
      organizationId: projects.organizationId,
      serverId: applications.serverId,
      name: applicationTasks.name,
      command: applicationTasks.command,
      enabled: applicationTasks.enabled,
    })
    .from(applicationTasks)
    .innerJoin(applications, eq(applicationTasks.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(applicationTasks.id, taskId))
    .limit(1);
  return row ?? null;
}

export async function markTaskEnqueued(db: Database, taskId: string, at: Date): Promise<void> {
  await db
    .update(applicationTasks)
    .set({ lastEnqueuedAt: at, updatedAt: at })
    .where(eq(applicationTasks.id, taskId));
}

/** Tasks left in `running` after the worker stopped. */
export async function selectStaleRunningTasks(
  db: Database,
  before: Date,
): Promise<{ id: string }[]> {
  return db
    .select({ id: applicationTasks.id })
    .from(applicationTasks)
    .where(and(eq(applicationTasks.lastStatus, "running"), lt(applicationTasks.lastRunAt, before)))
    .limit(100);
}
