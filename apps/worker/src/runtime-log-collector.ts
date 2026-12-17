import { parseRuntimeLogs } from "@enerthya/core/runtime-log";
import {
  getDb,
  insertRuntimeLogLines,
  selectRuntimeLogCursor,
  selectServingContainers,
  setRuntimeLogCursor,
} from "@enerthya/db";
import { logger } from "./log";
import { connectContainerHost } from "./server-runtime";

export const RUNTIME_LOG_INTERVAL_MS = 60_000;
/** A first look starts with the tail instead of replaying hours of old output. */
export const RUNTIME_LOG_TAIL = 200;

/** Reads each serving container's output since its cursor and stores it. */
export async function collectRuntimeLogs(now = new Date()): Promise<number> {
  const db = getDb();
  const targets = await selectServingContainers(db);
  let stored = 0;

  for (const target of targets) {
    try {
      const { client } = await connectContainerHost(target.containerId);
      const cursor = await selectRuntimeLogCursor(db, target.containerId);
      const logs = await client.getContainer(target.containerId).logs(
        cursor
          ? {
              stdout: true,
              stderr: true,
              timestamps: true,
              since: Math.max(0, Math.floor(Date.parse(cursor) / 1000) - 1),
            }
          : { stdout: true, stderr: true, timestamps: true, tail: RUNTIME_LOG_TAIL },
      );
      const text = Buffer.isBuffer(logs) ? logs.toString("utf8") : String(logs);
      const lines = parseRuntimeLogs(text, cursor);
      if (lines.length === 0) continue;
      const values = lines
        .filter((line) => line.message.length > 0)
        .map((line) => ({
          applicationId: target.applicationId,
          containerId: target.containerId,
          at: line.at,
          message: line.message,
        }));
      if (values.length > 0) {
        await insertRuntimeLogLines(db, values);
        stored += values.length;
      }
      await setRuntimeLogCursor(
        db,
        target.containerId,
        (lines.at(-1) as { timestamp: string }).timestamp,
      );
    } catch (error) {
      logger.debug(
        {
          applicationId: target.applicationId,
          containerId: target.containerId,
          error: error instanceof Error ? error.message : String(error),
        },
        "could not collect runtime logs",
      );
    }
  }
  // Keep the reference so the signature is honest for callers and tests.
  void now;
  return stored;
}

export function startRuntimeLogCollector(intervalMs = RUNTIME_LOG_INTERVAL_MS): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const count = await collectRuntimeLogs();
      if (count > 0) logger.debug({ lines: count }, "runtime log lines collected");
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "runtime log collector failed",
      );
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(() => void run(), intervalMs).unref();
}
