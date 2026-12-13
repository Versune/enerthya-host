import { APPLICATION_QUEUE, type ApplicationJob, redisConnection } from "@enerthya/core/queue";
import {
  connectRuntime,
  listApplicationContainers,
  removeApplicationVolumes,
  stopAndRemove,
} from "@enerthya/core/runtime";
import { getDb, removeApplication, selectApplication, withApplicationLock } from "@enerthya/db";
import { Worker } from "bullmq";
import { logger } from "./log";
import { publishAllRoutes } from "./proxy-server";

/**
 * Stops every container of an application, then deletes its row, then
 * republishes the proxy.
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
        const runtime = await connectRuntime();
        if (!runtime) {
          // The containers may still be running; keep the row so a retry can
          // find them, the same contract as a managed database removal.
          throw new Error("No container runtime answered.");
        }
        const containers = await listApplicationContainers(runtime.client, applicationId);
        for (const container of containers) {
          await stopAndRemove(runtime.client, container.id);
        }
        if (deleteData) {
          const inUse = await removeApplicationVolumes(runtime.client, applicationId);
          if (inUse.length > 0) {
            logger.warn(
              { applicationId, volumes: inUse },
              "volumes kept: another container uses them",
            );
          }
        }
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
  return new Worker(
    APPLICATION_QUEUE,
    async (job) => {
      const data = job.data as ApplicationJob;
      await runApplicationRemoval(data.applicationId, data.organizationId, {
        deleteData: data.deleteData === true,
      });
    },
    {
      connection: { ...redisConnection(redisUrl), maxRetriesPerRequest: null },
      concurrency: 1,
    },
  );
}
