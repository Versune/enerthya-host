import { rm } from "node:fs/promises";
import { PROJECT_QUEUE, type ProjectJob, redisConnection } from "@enerthya/core/queue";
import { connectRuntime, removeVolume, stopAndRemove } from "@enerthya/core/runtime";
import { deleteObject } from "@enerthya/core/s3";
import { getDb, removeProject, selectProjectTeardown, withAdvisoryLock } from "@enerthya/db";
import { Worker } from "bullmq";
import { logger } from "./log";
import { publishAllRoutes } from "./proxy-server";
import { removeApplicationEverywhere } from "./server-runtime";
import { resolveS3Config } from "./storage-provider";

const BACKUP_DIR = process.env.ENERTHYA_BACKUP_DIR ?? "/data/enerthya/backups";

/**
 * Destroys everything a project owns before the row cascades away: application
 * containers, managed-database containers and volumes, and the verified dumps.
 * The manifest is read while the rows still exist, so a retry re-enumerates
 * instead of acting on a half-deleted state.
 */
export async function runProjectTeardown(projectId: string, organizationId: string): Promise<void> {
  const db = getDb();
  const result = await withAdvisoryLock(
    db,
    `project:${projectId}`,
    async () => {
      const manifest = await selectProjectTeardown(db, organizationId, projectId);
      if (!manifest) return;

      const runtime = await connectRuntime();
      if (!runtime) throw new Error("No container runtime answered.");

      for (const applicationId of manifest.applicationIds) {
        await removeApplicationEverywhere(applicationId);
      }

      for (const database of manifest.databases) {
        const containers = await runtime.client.listContainers({
          all: true,
          filters: { label: [`enerthya.database=${database.id}`] },
        });
        for (const container of containers) {
          await stopAndRemove(runtime.client, container.Id);
        }
        await removeVolume(runtime.client, database.volumeName);
      }

      const s3 = await resolveS3Config(db, organizationId);
      for (const backup of manifest.backups) {
        if (backup.storagePath?.startsWith("s3://")) {
          if (!s3) continue;
          const prefix = `s3://${s3.bucket}/`;
          if (backup.storagePath.startsWith(prefix)) {
            await deleteObject(s3, backup.storagePath.slice(prefix.length));
          }
        } else if (backup.storagePath) {
          if (!backup.storagePath.startsWith(`${BACKUP_DIR}/`)) continue;
          await rm(backup.storagePath, { force: true });
        }
      }

      await removeProject(db, organizationId, projectId);
    },
    { waitMs: 60_000 },
  );

  if (!result.locked) throw new Error("Another operation is running on this project.");
  await publishAllRoutes();
}

export function startProjectWorker(redisUrl: string): Worker {
  const worker = new Worker(
    PROJECT_QUEUE,
    async (job) => {
      const data = job.data as ProjectJob;
      await runProjectTeardown(data.projectId, data.organizationId);
    },
    {
      connection: { ...redisConnection(redisUrl), maxRetriesPerRequest: null },
      concurrency: 1,
    },
  );
  // The row stays, so the removal can be asked for again; this says why.
  worker.on("failed", (job, error) =>
    logger.error({ projectId: job?.data?.projectId, err: error.message }, "project removal failed"),
  );
  return worker;
}
