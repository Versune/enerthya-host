import { randomUUID } from "node:crypto";
import { enqueueImageScanJob } from "@enerthya/core/queue";
import {
  getDb,
  insertImageScan,
  selectImageScans,
  selectLatestDeploymentImage,
  updateImageScan,
} from "@enerthya/db";
import { QueueUnavailableError } from "./databases";

/** Nothing has produced an image to scan yet. */
export class ScanUnavailableError extends Error {}

export function listImageScans(organizationId: string, applicationId: string) {
  return selectImageScans(getDb(), organizationId, applicationId, 5);
}

/**
 * Queues a vulnerability scan of the newest deployment image. The scan row is
 * created first so the worker has somewhere to write and the panel can show
 * that it is queued.
 */
export async function requestImageScan(
  organizationId: string,
  applicationId: string,
): Promise<string> {
  const db = getDb();
  const imageTag = await selectLatestDeploymentImage(db, organizationId, applicationId);
  if (!imageTag) {
    throw new ScanUnavailableError(
      "Deploy the application once before scanning; the scan reads the image the last deployment produced.",
    );
  }
  const id = randomUUID();
  await insertImageScan(db, { id, applicationId, imageTag });
  try {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueImageScanJob(redisUrl, id);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "The queue is unreachable.";
    await updateImageScan(db, id, {
      status: "failed",
      error: `The scan could not be queued: ${reason}`,
      finishedAt: new Date(),
    });
    throw new QueueUnavailableError(reason);
  }
  return id;
}
