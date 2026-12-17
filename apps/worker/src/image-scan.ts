import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseTrivyReport } from "@enerthya/core/image-scan";
import { enqueueImageScanJob } from "@enerthya/core/queue";
import {
  ensureVolume,
  execCapture,
  imageExists,
  pullImage,
  type RuntimeConnection,
  stopAndRemove,
} from "@enerthya/core/runtime";
import {
  type Database,
  getDb,
  insertImageScan,
  selectAutoScanTarget,
  selectImageScanJob,
  updateImageScan,
} from "@enerthya/db";
import tar from "tar-fs";
import { logger } from "./log";
import { connectServerById } from "./server-runtime";

/** Pinned scanner image; override with ENERTHYA_TRIVY_IMAGE for a mirror. */
export const TRIVY_IMAGE = process.env.ENERTHYA_TRIVY_IMAGE ?? "aquasec/trivy:0.58.2";
const TRIVY_CACHE_VOLUME = "enerthya-trivy-cache";
const MAX_SCAN_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * Trivy writes progress and warnings to stderr. Only stdout is the JSON the
 * parser reads, so stderr is kept in a file and printed only when the command
 * fails.
 */
const SCAN_SCRIPT =
  "trivy image --input /tmp/image.tar --format json --quiet --no-progress --scanners vuln 2>/tmp/trivy.err; " +
  'code=$?; if [ "$code" -ne 0 ]; then cat /tmp/trivy.err; fi; exit "$code"';

/**
 * Scans the image a deployment produced with Trivy. The image is exported from
 * the runtime and copied into a throwaway Trivy container, so the scanner never
 * receives the Docker socket. The result is written onto the scan row; a
 * failure is recorded there and rethrown for the queue log.
 */
export async function runImageScan(scanId: string): Promise<void> {
  const db = getDb();
  const scan = await selectImageScanJob(db, scanId);
  if (!scan) return;
  if (scan.status !== "queued") {
    logger.info({ scanId }, "image scan is no longer queued; leaving it alone");
    return;
  }

  await updateImageScan(db, scanId, { status: "running", startedAt: new Date() });

  let runtime: RuntimeConnection | null = null;
  let containerId: string | null = null;
  let directory: string | null = null;

  try {
    runtime = await connectServerById(scan.serverId);
    const { client } = runtime;

    if (!(await imageExists(client, scan.imageTag))) {
      throw new Error(
        `The image ${scan.imageTag} is no longer on the server. Deploy the application again and retry the scan.`,
      );
    }
    if (!(await imageExists(client, TRIVY_IMAGE))) {
      await pullImage(client, TRIVY_IMAGE);
    }
    await ensureVolume(client, TRIVY_CACHE_VOLUME);

    const container = await client.createContainer({
      name: `enerthya-scan-${scanId.slice(0, 8)}`,
      Image: TRIVY_IMAGE,
      // The Trivy image's entrypoint is the scanner itself; keep the container
      // alive so the image can be copied in and scanned through an exec.
      Entrypoint: ["sleep", "600"],
      User: "0",
      Labels: { "enerthya.managed": "true", "enerthya.scan": scanId },
      HostConfig: {
        AutoRemove: false,
        Memory: 1024 * 1024 * 1024,
        NanoCpus: 1_000_000_000,
        PidsLimit: 512,
        Binds: [`${TRIVY_CACHE_VOLUME}:/root/.cache/trivy`],
        LogConfig: { Type: "json-file", Config: { "max-size": "1m", "max-file": "1" } },
      },
    });
    containerId = container.id;
    await container.start();

    directory = await mkdtemp(join(tmpdir(), "enerthya-scan-"));
    const file = join(directory, "image.tar");
    await pipeline(await client.getImage(scan.imageTag).get(), createWriteStream(file));

    const archive = tar.pack(directory, { entries: ["image.tar"] });
    await container.putArchive(archive, { path: "/tmp" });

    const result = await execCapture(client, container.id, ["sh", "-c", SCAN_SCRIPT], {
      maxBytes: MAX_SCAN_OUTPUT_BYTES,
    });
    if (result.code !== 0) {
      throw new Error(`Trivy failed: ${result.output.toString().slice(-500)}`);
    }
    const report = parseTrivyReport(result.output.toString());

    await updateImageScan(db, scanId, {
      status: "succeeded",
      critical: report.critical,
      high: report.high,
      medium: report.medium,
      low: report.low,
      unknown: report.unknown,
      total: report.total,
      fixable: report.fixable,
      findings: report.findings,
      error: null,
      finishedAt: new Date(),
    });
    logger.info(
      {
        scanId,
        applicationId: scan.applicationId,
        total: report.total,
        critical: report.critical,
        high: report.high,
      },
      "image scan finished",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await updateImageScan(db, scanId, {
      status: "failed",
      error: message,
      finishedAt: new Date(),
    });
    throw error;
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    if (runtime && containerId) {
      await stopAndRemove(runtime.client, containerId).catch(() => undefined);
    }
  }
}

/**
 * Queues a scan after a deployment when the application asked for one. A scan
 * that cannot be queued is recorded as failed on its own row and never fails
 * the deployment that just succeeded.
 */
export async function enqueueDeploymentScan(
  db: Database,
  deploymentId: string,
): Promise<string | null> {
  const target = await selectAutoScanTarget(db, deploymentId);
  if (!target?.scanOnDeploy) return null;
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) return null;
  const scanId = randomUUID();
  await insertImageScan(db, {
    id: scanId,
    applicationId: target.applicationId,
    imageTag: target.imageTag,
  });
  try {
    await enqueueImageScanJob(redisUrl, scanId);
  } catch (error) {
    await updateImageScan(db, scanId, {
      status: "failed",
      error: `The scan could not be queued: ${error instanceof Error ? error.message : "The queue is unreachable."}`,
      finishedAt: new Date(),
    }).catch(() => undefined);
    return null;
  }
  return scanId;
}
