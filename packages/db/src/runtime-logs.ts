import { and, desc, eq, gt, ilike, inArray, lt, sql } from "drizzle-orm";
import type { Database } from "./client";
import { applications, environments, projects, runtimeLogCursors, runtimeLogs } from "./schema";

export async function selectRuntimeLogCursor(
  db: Database,
  containerId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ lastTimestamp: runtimeLogCursors.lastTimestamp })
    .from(runtimeLogCursors)
    .where(eq(runtimeLogCursors.containerId, containerId))
    .limit(1);
  return row?.lastTimestamp ?? null;
}

export async function insertRuntimeLogLines(
  db: Database,
  rows: { applicationId: string; containerId: string; at: Date; message: string }[],
): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(runtimeLogs).values(rows);
}

export async function setRuntimeLogCursor(
  db: Database,
  containerId: string,
  lastTimestamp: string,
): Promise<void> {
  await db
    .insert(runtimeLogCursors)
    .values({ containerId, lastTimestamp })
    .onConflictDoUpdate({
      target: runtimeLogCursors.containerId,
      set: { lastTimestamp, updatedAt: new Date() },
    });
}

export type RuntimeLogMatch = {
  id: number;
  applicationId: string;
  applicationName: string;
  at: Date;
  snippet: string;
};

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** Searches collected container output of one organization, newest first. */
export async function searchRuntimeLogs(
  db: Database,
  organizationId: string,
  options: { query?: string; applicationId?: string; limit?: number } = {},
): Promise<RuntimeLogMatch[]> {
  const query = (options.query ?? "").trim().slice(0, 200);
  const conditions = [eq(projects.organizationId, organizationId)];
  if (options.applicationId) conditions.push(eq(runtimeLogs.applicationId, options.applicationId));
  if (query) conditions.push(ilike(runtimeLogs.message, `%${escapeLike(query)}%`));
  const snippet = query
    ? sql<string>`substring(${runtimeLogs.message} from greatest(1, strpos(lower(${runtimeLogs.message}), lower(${query})) - 160) for 600)`
    : sql<string>`left(${runtimeLogs.message}, 600)`;
  return db
    .select({
      id: runtimeLogs.id,
      applicationId: runtimeLogs.applicationId,
      applicationName: applications.name,
      at: runtimeLogs.at,
      snippet,
    })
    .from(runtimeLogs)
    .innerJoin(applications, eq(runtimeLogs.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(and(...conditions))
    .orderBy(desc(runtimeLogs.at), desc(runtimeLogs.id))
    .limit(Math.min(Math.max(options.limit ?? 50, 1), 100));
}

/** Deletes container output past each application's retention window. Zero keeps it. */
export async function pruneExpiredRuntimeLogs(db: Database, now = new Date()): Promise<number> {
  const stale = db
    .select({ id: runtimeLogs.id })
    .from(runtimeLogs)
    .innerJoin(applications, eq(runtimeLogs.applicationId, applications.id))
    .where(
      and(
        gt(applications.logRetentionDays, 0),
        lt(
          runtimeLogs.at,
          sql`${now.toISOString()}::timestamptz - make_interval(days => ${applications.logRetentionDays})`,
        ),
      ),
    );
  const rows = await db
    .delete(runtimeLogs)
    .where(inArray(runtimeLogs.id, stale))
    .returning({ id: runtimeLogs.id });
  return rows.length;
}
