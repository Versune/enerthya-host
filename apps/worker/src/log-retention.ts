import { getDb, pruneExpiredDeploymentLogs } from "@enerthya/db";
import { logger } from "./log";

const SWEEP_INTERVAL_MS = 60 * 60_000;

/** Clears deployment logs past each application's retention window. */
export function runLogRetention(now = new Date()): Promise<number> {
  return pruneExpiredDeploymentLogs(getDb(), now);
}

export function startLogRetention(intervalMs = SWEEP_INTERVAL_MS): () => void {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const cleared = await runLogRetention();
      if (cleared > 0) logger.info({ cleared }, "deployment logs pruned");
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
