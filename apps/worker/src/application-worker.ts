import { APPLICATION_QUEUE, type ApplicationJob, redisConnection } from "@enerthya/core/queue";
import {
  getDb,
  removeApplication,
  selectApplication,
  selectPreviewChildIds,
  withApplicationLock,
} from "@enerthya/db";
import { Worker } from "bullmq";
import {
  deleteApplicationBackupFiles,
  runApplicationBackup,
  runApplicationBackupDrill,
  runApplicationRestore,
} from "./application-backup";
import { runImageScan } from "./image-scan";
import { logger } from "./log";
import { publishAllRoutes } from "./proxy-server";
import { removeApplicationEverywhere } from "./server-runtime";
import { runApplicationTask } from "./tasks";

/**
 * Stops every container of an application on every host it ran on, then
 * deletes its row, then republishes the proxy.
 *
 * The row is the only handle the worker has on the containers, so it is
 * deleted last. A missing row means an earlier run already finished the
 * destructive part; the publish still runs, which makes a retry after a failed
 * publish work. A deploy or another removal of the same application is fenced
 * off by the advisory lock.
 *
 * Volumes are kept unless the operator asked for them to go: the row can be
 * created again, the data cannot.
 */
export async function runApplicationRemoval(
  applicationId: string,
  organizationId: string,
  { deleteData = false }: { deleteData?: boolean } = {},
): Promise<void> {
  const db = getDb();
  const result = await withApplicationLock(
    db,
    applicationId,
    async () => {
      const application = await selectApplication(db, organizationId, applicationId);
      if (application) {
        // Preview applications are children of this one and would be deleted
        // by the foreign key; stop their containers and data first so nothing
        // is left for the orphan sweep.
        for (const previewId of await selectPreviewChildIds(db, applicationId)) {
          await removeApplicationEverywhere(previewId, { deleteData: true });
        }
        // A host that does not answer may still run the containers; it throws,
        // and the row stays so a retry can find them, the same contract as a
        // managed database removal.
        const inUse = await removeApplicationEverywhere(applicationId, { deleteData });
        if (inUse.length > 0) {
          logger.warn(
            { applicationId, volumes: inUse },
            "volumes kept: another container uses them",
          );
        }
        // The backup rows cascade with the application; their archives do not,
        // so they are removed while the rows still name them.
        await deleteApplicationBackupFiles(db, applicationId, organizationId);
        await removeApplication(db, organizationId, applicationId);
      }
    },
    { waitMs: 60_000 },
  );

  if (!result.locked) {
    throw new Error("Another operation is running on this application.");
  }
  await publishAllRoutes();
}

export function startApplicationWorker(redisUrl: string): Worker {
  const worker = new Worker(
    APPLICATION_QUEUE,
    async (job) => {
      const data = job.data as ApplicationJob;
      if (data.action === "task") {
        await runApplicationTask(data.taskId);
        return;
      }
      if (data.action === "scan") {
        await runImageScan(data.scanId);
        return;
      }
      if (data.action === "backup") {
        await runApplicationBackup(data.backupId);
        return;
      }
      if (data.action === "restore") {
        await runApplicationRestore(data.backupId);
        return;
      }
      if (data.action === "drill") {
        await runApplicationBackupDrill(data.backupId);
        return;
      }
      await runApplicationRemoval(data.applicationId, data.organizationId, {
        deleteData: data.deleteData === true,
      });
    },
    {
      connection: { ...redisConnection(redisUrl), maxRetriesPerRequest: null },
      concurrency: 1,
    },
  );
  // The row stays, so the removal can be asked for again; this says why.
  worker.on("failed", (job, error) =>
    logger.error(
      {
        applicationId: job?.data?.applicationId,
        taskId: job?.data?.taskId,
        scanId: job?.data?.scanId,
        backupId: job?.data?.backupId,
        action: job?.data?.action,
        err: error.message,
      },
      "application job failed",
    ),
  );
  return worker;
}
