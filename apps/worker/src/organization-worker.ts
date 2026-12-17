import { rm } from "node:fs/promises";
import { removeProxyContainer } from "@enerthya/core/proxy-container";
import {
  enqueueOrganizationTeardown,
  ORGANIZATION_QUEUE,
  type OrganizationJob,
  redisConnection,
} from "@enerthya/core/queue";
import {
  connectRuntime,
  listApplicationContainers,
  removeVolume,
  stopAndRemove,
} from "@enerthya/core/runtime";
import { deleteObject } from "@enerthya/core/s3";
import {
  deleteOrganizationTeardown,
  getDb,
  listPendingOrganizationTeardowns,
  organizationExists,
  selectOrganizationTeardown,
} from "@enerthya/db";
import { Worker } from "bullmq";
import { logger } from "./log";
import { publishAllRoutes } from "./proxy-server";
import { connectHost, removeApplicationFrom } from "./server-runtime";
import { resolveS3Config } from "./storage-provider";

const BACKUP_DIR = process.env.ENERTHYA_BACKUP_DIR ?? "/data/enerthya/backups";

/**
 * Destroys the host resources captured by the beforeDeleteOrganization hook.
 * The organization row is already gone by the time this runs; if it is still
 * there, the deletion failed and the manifest is left for that retry.
 */
export async function runOrganizationTeardown(organizationId: string): Promise<void> {
  const db = getDb();
  if (await organizationExists(db, organizationId)) {
    throw new Error("The organization still exists; refusing to tear down its resources.");
  }

  const manifest = await selectOrganizationTeardown(db, organizationId);
  if (!manifest) {
    await publishAllRoutes();
    return;
  }

  const runtime = await connectRuntime();
  if (!runtime) throw new Error("No container runtime answered.");

  for (const applicationId of manifest.applicationIds) {
    const containers = await listApplicationContainers(runtime.client, applicationId);
    for (const container of containers) await stopAndRemove(runtime.client, container.id);
  }

  for (const database of manifest.databases) {
    const containers = await runtime.client.listContainers({
      all: true,
      filters: { label: [`enerthya.database=${database.id}`] },
    });
    for (const container of containers) await stopAndRemove(runtime.client, container.Id);
    await removeVolume(runtime.client, database.volumeName);
  }

  const s3 = await resolveS3Config(db, organizationId);
  for (const backup of [...manifest.backups, ...(manifest.applicationBackups ?? [])]) {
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

  // Last, so a host that does not answer delays only its own containers. The
  // manifest stays until every one has answered.
  for (const { applicationId, server } of manifest.remoteApplications ?? []) {
    await removeApplicationFrom(server, applicationId);
  }

  for (const server of manifest.remoteProxies ?? []) {
    const { client } = await connectHost(server);
    await removeProxyContainer(client, server.id);
  }

  await deleteOrganizationTeardown(db, organizationId);
  await publishAllRoutes();
}

/** Re-enqueues a teardown left pending by a worker that died before finishing. */
export async function reconcileOrganizationTeardowns(redisUrl: string): Promise<void> {
  let ids: string[];
  try {
    ids = await listPendingOrganizationTeardowns(getDb());
  } catch (error) {
    logger.error({ err: error }, "could not list pending organization teardowns");
    return;
  }
  for (const organizationId of ids) {
    await enqueueOrganizationTeardown(redisUrl, organizationId).catch((error: unknown) => {
      logger.error({ organizationId, err: error }, "could not re-enqueue organization teardown");
    });
  }
}

export function startOrganizationWorker(redisUrl: string): Worker {
  const worker = new Worker(
    ORGANIZATION_QUEUE,
    async (job) => {
      const data = job.data as OrganizationJob;
      await runOrganizationTeardown(data.organizationId);
    },
    {
      connection: { ...redisConnection(redisUrl), maxRetriesPerRequest: null },
      concurrency: 1,
    },
  );
  // The row stays, so the removal can be asked for again; this says why.
  worker.on("failed", (job, error) =>
    logger.error(
      { organizationId: job?.data?.organizationId, err: error.message },
      "organization removal failed",
    ),
  );
  return worker;
}
