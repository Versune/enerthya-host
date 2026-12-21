/**
 * The worker owns everything that outlives a request: builds, deploys, health
 * checks, backups, metrics collection and cron. The panel enqueues work and
 * reads state; it never builds or deploys inside a route handler.
 *
 * Today it consumes the deployment queue and resolves the source of each
 * deployment. The container runtime lands in the next slice; until then every
 * deployment stops with an explicit failure rather than claiming success.
 */

import {
  APPLICATION_QUEUE,
  DEPLOY_QUEUE,
  type DeployJob,
  enqueueDeployment,
  enqueueDropRestoreJob,
  ORGANIZATION_QUEUE,
  PROJECT_QUEUE,
  redisConnection,
} from "@enerthya/core/queue";
import {
  getDb,
  markDeploymentAttemptsLost,
  selectInFlightDeployments,
  selectStaleDeployments,
  transitionDeployment,
} from "@enerthya/db";
import { Worker } from "bullmq";
import { startApplicationBackupDrills } from "./application-backup";
import { startApplicationWatch } from "./application-watch";
import { startApplicationWorker } from "./application-worker";
import { expireRestores, sweepVerificationContainers } from "./backup";
import { startBackupScheduler } from "./backup-scheduler";
import { startDatabaseWorker } from "./database-worker";
import { recoverPreviousVersion, runDeployment } from "./deploy";
import { expireQueuedDeployments, failDeploymentJob } from "./deploy-recovery";
import { startDiskWatch } from "./disk-watch";
import { startDomainChecker } from "./domain-checker";
import { startEmailServer } from "./email-server";
import { startEnvironmentNetworks } from "./environment-network";
import { startExampleServer } from "./example-server";
import { startHostStatsServer } from "./host-stats-server";
import { logger } from "./log";
import { startLogRetention } from "./log-retention";
import { startLogServer } from "./log-server";
import { startMetricRecorder } from "./metric-recorder";
import { reconcileOrganizationTeardowns, startOrganizationWorker } from "./organization-worker";
import { startOrphanSweep } from "./orphan-sweep";
import { startOutputServer } from "./output-server";
import { startPanelBackups } from "./panel-backup";
import { startPortSync } from "./port-sync";
import { startProjectWorker } from "./project-worker";
import { startProxyServer } from "./proxy-server";
import { startRemoteProxies } from "./remote-proxies";
import { startRuntimeLogCollector } from "./runtime-log-collector";
import { startRuntimeProbeServer } from "./runtime-probe-server";
import { startStatsServer } from "./stats-server";
import { startTaskScheduler } from "./tasks";
import { startTerminalServer } from "./terminal-server";

export const WORKER_NAME = "enerthya-worker";

/**
 * A deployment that started and never finished is stranded: the row sits in
 * `building`, `deploying` or `healthcheck` and no job will ever pick it up, so
 * nothing retries and nothing tells the person why. This puts each one back on
 * the queue marked `resume`; the pipeline then continues at its first
 * unfinished step instead of cloning again.
 */
async function reconcileInterruptedDeployments(redisUrl: string): Promise<void> {
  const db = getDb();
  const expired = await expireQueuedDeployments(new Date(), db).catch((error: unknown) => {
    logger.error({ err: error }, "could not expire queued deployments");
    return [];
  });
  if (expired.length > 0) {
    logger.warn({ deploymentIds: expired }, "queued deployments expired");
  }

  let lost: string[] = [];
  try {
    lost = await selectStaleDeployments(db, new Date(Date.now() - 2 * 60_000));
  } catch (error) {
    logger.error({ err: error }, "could not look for deployments without a heartbeat");
  }
  for (const deploymentId of lost) {
    const failed = await transitionDeployment(
      db,
      deploymentId,
      ["building", "deploying", "healthcheck"],
      "failed",
      {
        error: "The worker running this deployment stopped responding.",
        finishedAt: new Date(),
      },
    ).catch(() => false);
    if (failed) {
      await markDeploymentAttemptsLost(db, deploymentId);
      logger.warn({ deploymentId }, "deployment lost its worker; marked failed");
      await recoverPreviousVersion(deploymentId).catch((error: unknown) =>
        logger.error({ deploymentId, err: error }, "could not restore the previous version"),
      );
    }
  }

  let stranded: string[];
  try {
    stranded = await selectInFlightDeployments(db);
  } catch (error) {
    logger.error({ err: error }, "could not look for interrupted deployments");
    return;
  }
  for (const deploymentId of stranded) {
    logger.warn({ deploymentId }, "deployment was interrupted; resuming it");
    await enqueueDeployment(redisUrl, deploymentId, { resume: true }).catch((error: unknown) => {
      logger.error({ deploymentId, err: error }, "could not re-enqueue the interrupted deployment");
    });
  }
}

export function startWorker(redisUrl: string): Worker<DeployJob> {
  const worker = new Worker<DeployJob>(
    DEPLOY_QUEUE,
    async (job) => {
      await runDeployment(job.data.deploymentId, { resume: job.data.resume === true });
    },
    {
      // BullMQ requires a connection that never gives up on a transient error;
      // the block-timeout polling is how it waits for new work.
      connection: { ...redisConnection(redisUrl), maxRetriesPerRequest: null },
      concurrency: 2,
    },
  );

  worker.on("failed", (job, error) => {
    logger.error({ jobId: job?.id, err: error.message }, "deployment job failed");
    const deploymentId = job?.data?.deploymentId;
    if (!deploymentId) return;
    // The pipeline fails the row it owns; this covers the process that died
    // before that path ran, so a failed job never leaves a deployment in
    // flight with an open attempt.
    void failDeploymentJob(deploymentId, `The deployment job failed: ${error.message}`, getDb())
      .then((failed) => {
        if (!failed) return;
        logger.warn({ deploymentId }, "deployment failed by the queue");
        return recoverPreviousVersion(deploymentId);
      })
      .catch((recoveryError: unknown) =>
        logger.error(
          { deploymentId, err: recoveryError },
          "could not record the failed deployment",
        ),
      );
  });
  worker.on("error", (error) => {
    logger.error({ err: error.message }, "queue error");
  });

  return worker;
}

const redisUrl = process.env.REDIS_URL;
if (redisUrl) {
  const worker = startWorker(redisUrl);
  startDatabaseWorker(redisUrl);
  startApplicationWorker(redisUrl);
  startProjectWorker(redisUrl);
  startOrganizationWorker(redisUrl);
  void reconcileInterruptedDeployments(redisUrl);
  // A queue that stops draining must not hold an organization's only deploy
  // slot forever; this sweep only touches deployments that never started.
  const deadline = setInterval(() => {
    void expireQueuedDeployments()
      .then((expired) => {
        if (expired.length > 0)
          logger.warn({ deploymentIds: expired }, "queued deployments expired");
      })
      .catch((error: unknown) =>
        logger.error({ err: error }, "could not expire queued deployments"),
      );
  }, 5 * 60_000);
  deadline.unref();

  // A restore exists to be looked at. Without this it stays on the operator's
  // disk forever, so the sweep drops it after the TTL.
  const restoreSweep = setInterval(() => {
    void expireRestores()
      .then(async (ids) => {
        for (const id of ids) {
          await enqueueDropRestoreJob(redisUrl, id).catch((error: unknown) =>
            logger.error({ backupId: id, err: error }, "could not queue the restore drop"),
          );
        }
        if (ids.length > 0) logger.warn({ backupIds: ids }, "restore databases expired");
      })
      .catch((error: unknown) =>
        logger.error({ err: error }, "could not look for expired restores"),
      );
  }, 30 * 60_000);
  restoreSweep.unref();

  void reconcileOrganizationTeardowns(redisUrl);
  logger.info(
    {
      queues: [DEPLOY_QUEUE, "databases", APPLICATION_QUEUE, PROJECT_QUEUE, ORGANIZATION_QUEUE],
    },
    "listening",
  );

  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl) {
    startLogRetention();
    startLogServer(databaseUrl);
    startStatsServer(databaseUrl);
    startOutputServer(databaseUrl);
    // A backup killed mid-run leaves its verification server behind, holding
    // a customer dump. Clear those before this process starts new backups.
    void sweepVerificationContainers();
    startOrphanSweep();
    startEnvironmentNetworks();
    startBackupScheduler(redisUrl);
    startTaskScheduler(redisUrl);
    startApplicationBackupDrills();
    startPanelBackups(databaseUrl);
    logger.info({ intervalMs: 300_000 }, "backup scheduler running");
    startEmailServer(databaseUrl);
    startHostStatsServer(databaseUrl);
    startRuntimeProbeServer(databaseUrl);
    startMetricRecorder();
    startApplicationWatch();
    startExampleServer(databaseUrl, async () => {
      await worker.waitUntilReady();
      return worker.isRunning();
    });
    startTerminalServer(databaseUrl);
    startProxyServer(databaseUrl);
    startRemoteProxies(databaseUrl);
    startPortSync();
    startDomainChecker();
    startDiskWatch();
    startRuntimeLogCollector();
    logger.info("terminal server listening on terminal_start");
  } else
    logger.warn("DATABASE_URL is not set; logs, metrics and backup scheduling are unavailable");

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "closing");
    await worker.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
} else {
  logger.error("REDIS_URL is not set; nothing to consume");
  process.exit(1);
}
