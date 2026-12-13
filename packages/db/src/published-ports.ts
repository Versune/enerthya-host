import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "./client";
import { databases, deployments } from "./schema";

/** The host port a running container publishes now, keyed by the row it serves. */
export type PublishedPort = { id: string; port: number };
export type PublishedDeploymentPort = PublishedPort & { containerId: string };

/**
 * Stores the ports that changed and returns the deployments they belong to.
 *
 * Only a `running` row whose container is the one observed is touched: a
 * deployment in flight records its own port, and a stray container of an older
 * one must not redirect anything.
 */
export async function updateDeploymentPorts(
  db: Database,
  observed: PublishedDeploymentPort[],
): Promise<string[]> {
  if (observed.length === 0) return [];
  const rows = await db
    .select({
      id: deployments.id,
      containerId: deployments.containerId,
      hostPort: deployments.hostPort,
    })
    .from(deployments)
    .where(
      and(
        inArray(
          deployments.id,
          observed.map((entry) => entry.id),
        ),
        eq(deployments.status, "running"),
      ),
    );

  const changed: string[] = [];
  for (const row of rows) {
    const now = observed.find(
      (entry) => entry.id === row.id && entry.containerId === row.containerId,
    );
    if (!now || now.port === row.hostPort) continue;
    await db
      .update(deployments)
      .set({ hostPort: now.port })
      .where(and(eq(deployments.id, row.id), eq(deployments.containerId, now.containerId)));
    changed.push(row.id);
  }
  return changed;
}

/** The same for managed databases, whose port is part of the connection string. */
export async function updateDatabasePorts(
  db: Database,
  observed: PublishedPort[],
): Promise<string[]> {
  if (observed.length === 0) return [];
  const rows = await db
    .select({ id: databases.id, port: databases.port })
    .from(databases)
    .where(
      and(
        inArray(
          databases.id,
          observed.map((entry) => entry.id),
        ),
        eq(databases.status, "running"),
      ),
    );

  const changed: string[] = [];
  for (const row of rows) {
    const now = observed.find((entry) => entry.id === row.id);
    if (!now || now.port === row.port) continue;
    await db
      .update(databases)
      .set({ port: now.port, updatedAt: new Date() })
      .where(eq(databases.id, row.id));
    changed.push(row.id);
  }
  return changed;
}
