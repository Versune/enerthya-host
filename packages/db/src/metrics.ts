import { and, desc, eq, gte, isNotNull, lt, type SQL, sql } from "drizzle-orm";
import type { Database } from "./client";
import { applicationMetrics, deployments, hostMetrics } from "./schema";

export type Measurement = { cpuPercent: number; memoryUsed: number; memoryLimit: number };
export type ApplicationMeasurement = Measurement & { applicationId: string };

/** The container that serves each application now: the newest running deployment of each. */
export async function selectServingContainers(
  db: Database,
): Promise<{ applicationId: string; containerId: string }[]> {
  const rows = await db
    .selectDistinctOn([deployments.applicationId], {
      applicationId: deployments.applicationId,
      containerId: deployments.containerId,
    })
    .from(deployments)
    .where(and(eq(deployments.status, "running"), isNotNull(deployments.containerId)))
    .orderBy(deployments.applicationId, desc(deployments.finishedAt));
  return rows.flatMap(({ applicationId, containerId }) =>
    containerId ? [{ applicationId, containerId }] : [],
  );
}

/**
 * Stores one minute. The first writer of a minute wins. An application removed
 * while it was being measured is skipped, so it cannot take the others with it.
 */
export async function insertApplicationMetrics(
  db: Database,
  at: Date,
  measured: ApplicationMeasurement[],
): Promise<void> {
  for (const row of measured) {
    await db.execute(sql`
      insert into ${applicationMetrics} (application_id, at, cpu_percent, memory_used, memory_limit)
      select id, ${at.toISOString()}::timestamptz, ${row.cpuPercent}::real,
        ${row.memoryUsed}::bigint, ${row.memoryLimit}::bigint
      from application where id = ${row.applicationId}
      on conflict do nothing
    `);
  }
}

export async function insertHostMetric(
  db: Database,
  at: Date,
  measured: Measurement,
): Promise<void> {
  await db
    .insert(hostMetrics)
    .values({ at, ...measured })
    .onConflictDoNothing();
}

/** Drops what is older than the retention window. */
export async function deleteMetricsBefore(db: Database, before: Date): Promise<void> {
  await db.delete(applicationMetrics).where(lt(applicationMetrics.at, before));
  await db.delete(hostMetrics).where(lt(hostMetrics.at, before));
}

/** One step of a chart: the average of its samples, and the highest of them. */
export type MetricStepRow = {
  at: number;
  cpu: number;
  cpuPeak: number;
  memory: number;
  memoryPeak: number;
  memoryLimit: number;
};

type MetricWindow = { since: Date; stepSeconds: number };

async function selectSteps(
  db: Database,
  table: typeof applicationMetrics | typeof hostMetrics,
  { since, stepSeconds }: MetricWindow,
  only?: SQL,
): Promise<MetricStepRow[]> {
  // The step is inlined because Postgres must see the same expression in the
  // select and the group by; it comes from a constant, never from a request.
  const step = sql.raw(String(Math.trunc(stepSeconds)));
  const at = sql<number>`(floor(extract(epoch from ${table.at}) / ${step}) * ${step})::bigint`;
  return db
    .select({
      at: at.mapWith(Number),
      cpu: sql`avg(${table.cpuPercent})`.mapWith(Number),
      cpuPeak: sql`max(${table.cpuPercent})`.mapWith(Number),
      memory: sql`avg(${table.memoryUsed})`.mapWith(Number),
      memoryPeak: sql`max(${table.memoryUsed})`.mapWith(Number),
      memoryLimit: sql`max(${table.memoryLimit})`.mapWith(Number),
    })
    .from(table)
    .where(and(gte(table.at, since), only))
    .groupBy(at)
    .orderBy(at);
}

/** The caller checks that the application belongs to the organization. */
export async function selectApplicationMetrics(
  db: Database,
  applicationId: string,
  window: MetricWindow,
): Promise<MetricStepRow[]> {
  return selectSteps(
    db,
    applicationMetrics,
    window,
    eq(applicationMetrics.applicationId, applicationId),
  );
}

export async function selectHostMetrics(
  db: Database,
  window: MetricWindow,
): Promise<MetricStepRow[]> {
  return selectSteps(db, hostMetrics, window);
}
