import {
  type Database,
  getDb,
  markDeploymentAttemptsLost,
  selectQueuedDeploymentsBefore,
  transitionDeployment,
} from "@enerthya/db";

export const QUEUE_DEADLINE_MS = 30 * 60_000;

const IN_FLIGHT = ["queued", "building", "deploying", "healthcheck"] as const;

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

/**
 * A job the queue reports as failed must not leave its deployment in flight.
 * The pipeline already fails the row it owns, so this only moves a row that is
 * still building/deploying/healthcheck — the case where the process died
 * before the error path ran — and closes whatever attempt stayed open. It is
 * idempotent: if the row is already terminal the transition touches nothing.
 */
export async function failDeploymentJob(
  deploymentId: string,
  reason: string,
  db: Database = getDb(),
  now = new Date(),
): Promise<boolean> {
  const failed = await transitionDeployment(db, deploymentId, [...IN_FLIGHT], "failed", {
    error: reason,
    finishedAt: now,
  });
  if (!failed) return false;
  await markDeploymentAttemptsLost(db, deploymentId);
  return true;
}
