import {
  type Database,
  getDb,
  selectQueuedDeploymentsBefore,
  transitionDeployment,
} from "@enerthya/db";

export const QUEUE_DEADLINE_MS = 30 * 60_000;

/**
 * A deployment that never left `queued` was never picked up. Failing it after
 * the deadline frees the organization's in-flight slot and tells the operator
 * what happened. Only `queued` rows are touched: a running build is already
 * covered by the attempt heartbeat, and stopping it needs real cancellation.
 */
export async function expireQueuedDeployments(
  now = new Date(),
  db: Database = getDb(),
): Promise<string[]> {
  const ids = await selectQueuedDeploymentsBefore(db, new Date(now.getTime() - QUEUE_DEADLINE_MS));
  const expired: string[] = [];
  for (const deploymentId of ids) {
    const failed = await transitionDeployment(db, deploymentId, ["queued"], "failed", {
      error: "The deploy queue did not pick this up within 30 minutes.",
      finishedAt: now,
    });
    if (failed) expired.push(deploymentId);
  }
  return expired;
}
