import { getDb, pruneExpiredDeploymentLogs, pruneExpiredRuntimeLogs } from "@enerthya/db";
import { logger } from "./log";

const SWEEP_INTERVAL_MS = 60 * 60_000;

/** Clears deployment and container logs past each application's retention window. */
export async function runLogRetention(now = new Date()): Promise<number> {
  const db = getDb();
  const [deployments, runtime] = await Promise.all([
    pruneExpiredDeploymentLogs(db, now),
    pruneExpiredRuntimeLogs(db, now),
  ]);
  return deployments + runtime;
}

export function startLogRetention(intervalMs = SWEEP_INTERVAL_MS): () => void {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const cleared = await runLogRetention();
      if (cleared > 0) logger.info({ cleared }, "stored logs pruned");
    } catch (error) {
      logger.warn({ err: (error as Error).message }, "log retention sweep failed");
    } finally {
      running = false;
    }
  };
  void sweep();
  const timer = setInterval(() => void sweep(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
