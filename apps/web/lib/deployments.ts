import { randomUUID } from "node:crypto";
import { enqueueDeployment } from "@enerthya/core/queue";
import { targetRefusal } from "@enerthya/core/target";
import {
  applicationInOrganization,
  countInFlightDeployments,
  type Database,
  type DeploymentDetails,
  type DeploymentFilters,
  type DeploymentServiceRow,
  type DeploymentSummary,
  getDb,
  insertDeployment,
  type RollbackCandidate,
  selectApplicationServer,
  selectDeploymentDetails,
  selectDeploymentServices,
  selectDeployments,
  selectDeployServer,
  selectRollbackCandidate,
  selectRollbackCandidates,
  transitionDeployment,
  withAdvisoryLock,
} from "@enerthya/db";

export type DeploymentRow = DeploymentSummary;

/** The deployment row was written, but Redis refused the job. */
export class QueueUnavailableError extends Error {}

/** Nothing has run for this application, so there is nothing to go back to. */
export class RollbackUnavailableError extends Error {}

/** The organization already has a deployment in flight. */
export class DeploymentQuotaError extends Error {}

/** The server an application is placed on cannot receive a deployment now. */
export class TargetUnavailableError extends Error {}

const MAX_IN_FLIGHT_DEPLOYMENTS = 1;

/**
 * Where a deployment goes, checked right before the row is written. The
 * application's placement is re-read here, not trusted from the request: a
 * probe goes stale, and a queued job that cannot connect would fail after a
 * build instead of now with a sentence.
 */
async function placementFor(
  db: Database,
  applicationId: string,
  serverIdOverride?: string | null,
): Promise<string | null> {
  if (serverIdOverride !== undefined) {
    if (!serverIdOverride) return null;
    const override = await selectDeployServer(db, serverIdOverride);
    if (!override) throw new TargetUnavailableError("That server no longer exists.");
    const refusal = targetRefusal(override);
    if (refusal) throw new TargetUnavailableError(refusal);
    return override.id;
  }

  const server = await selectApplicationServer(db, applicationId);
  if (!server) return null;
  const refusal = targetRefusal(server);
  if (refusal) throw new TargetUnavailableError(refusal);
  return server.id;
}

/**
 * One deployment at a time per organization, checked under an advisory lock so
 * two concurrent requests cannot both pass. The shared worker has two slots;
 * without this, one tenant can occupy both and stall every other organization.
 */
async function withDeploymentAdmission<T>(
  db: Database,
  organizationId: string,
  run: () => Promise<T>,
): Promise<T> {
  const result = await withAdvisoryLock(
    db,
    `deploy-admission:${organizationId}`,
    async () => {
      const inFlight = await countInFlightDeployments(db, organizationId);
      if (inFlight >= MAX_IN_FLIGHT_DEPLOYMENTS) return { admitted: false as const };
      return { admitted: true as const, value: await run() };
    },
    { waitMs: 10_000 },
  );
  if (!result.locked || !result.value.admitted) {
    throw new DeploymentQuotaError(
      "This organization already has a deployment in flight. Wait for it to finish.",
    );
  }
  return result.value.value;
}

export function listDeployments(
  organizationId: string,
  limit?: number,
  filters?: DeploymentFilters & { offset?: number },
): Promise<DeploymentRow[]> {
  return selectDeployments(getDb(), organizationId, limit, filters);
}

export function getDeploymentDetails(
  organizationId: string,
  id: string,
): Promise<DeploymentDetails | null> {
  return selectDeploymentDetails(getDb(), organizationId, id);
}

/** The newest attempt for one application: what its detail page summarises. */
export async function latestDeployment(
  organizationId: string,
  applicationId: string,
): Promise<DeploymentRow | null> {
  const [row] = await selectDeployments(getDb(), organizationId, 1, { applicationId });
  return row ?? null;
}

/** The per-service rows of one Compose deployment, in name order. */
export function listDeploymentServices(deploymentId: string): Promise<DeploymentServiceRow[]> {
  return selectDeploymentServices(getDb(), deploymentId);
}

export function formatDeploymentTimestamp(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** One entry per application that has a deployment worth returning to. */
export function listRollbackCandidates(organizationId: string): Promise<RollbackCandidate[]> {
  return selectRollbackCandidates(getDb(), organizationId);
}

/**
 * Writes the row first, then hands it to the worker. If Redis is down the
 * history shows a failed deployment with the reason instead of losing the
 * request entirely.
 */
async function recordAndEnqueue(
  db: Database,
  input: {
    id: string;
    applicationId: string;
    imageTag?: string;
    rollbackOfId?: string;
    serverId: string | null;
    requestedBy?: string;
  },
): Promise<string> {
  const { requestedBy, ...row } = input;
  await insertDeployment(db, {
    ...row,
    ...(requestedBy
      ? { log: `[${new Date().toISOString().slice(11, 19)}] Requested by ${requestedBy}.\n` }
      : {}),
  });

  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueDeployment(redisUrl, input.id);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "The queue is unreachable.";
    await transitionDeployment(db, input.id, ["queued"], "failed", {
      error: `The deployment could not be queued: ${reason}`,
      finishedAt: new Date(),
    });
    throw new QueueUnavailableError(reason);
  }

  return input.id;
}

export async function startDeployment(
  organizationId: string,
  applicationId: string,
  /** Who asked, for the log, when it was not a person in the panel. */
  requestedBy?: string,
): Promise<string> {
  const db = getDb();
  if (!(await applicationInOrganization(db, organizationId, applicationId))) {
    throw new Error("Application not found");
  }
  return withDeploymentAdmission(db, organizationId, async () => {
    const serverId = await placementFor(db, applicationId);
    return recordAndEnqueue(db, { id: randomUUID(), applicationId, serverId, requestedBy });
  });
}

/**
 * Queues the image of the newest deployment that reached `running`. The new
 * row records which deployment it undoes, so the history explains itself.
 */
export async function startRollback(
  organizationId: string,
  applicationId: string,
  requestedBy?: string,
): Promise<string> {
  const db = getDb();
  if (!(await applicationInOrganization(db, organizationId, applicationId))) {
    throw new Error("Application not found");
  }

  const candidate = await selectRollbackCandidate(db, organizationId, applicationId);
  if (!candidate) {
    throw new RollbackUnavailableError(
      "This application has no deployment that reached running, so there is nothing to roll back to.",
    );
  }

  // The image exists on the host that served it, so the rollback is placed
  // there — not where the application points now. The worker refuses a
  // mismatch if the two ever disagree.
  return withDeploymentAdmission(db, organizationId, async () => {
    const serverId = await placementFor(db, applicationId, candidate.serverId);
    return recordAndEnqueue(db, {
      id: randomUUID(),
      applicationId,
      imageTag: candidate.imageTag,
      rollbackOfId: candidate.deploymentId,
      serverId,
      requestedBy,
    });
  });
}
