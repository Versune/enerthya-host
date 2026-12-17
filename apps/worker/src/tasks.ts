/**
 * Scheduled tasks and one-off scripts.
 *
 * A task is a command run inside the application's running container — the
 * same boundary as the web terminal, never on the host. The scheduler is a
 * plain interval that looks for tasks whose cron slot has passed and enqueues
 * them on the application queue, so a slow sweep cannot overlap itself.
 */
import { isCronDue } from "@enerthya/core/cron";
import { enqueueApplicationTaskJob } from "@enerthya/core/queue";
import { execCapture, listApplicationContainers } from "@enerthya/core/runtime";
import {
  getDb,
  markTaskEnqueued,
  selectApplicationTaskJob,
  selectEnabledTasks,
  selectStaleRunningTasks,
  updateApplicationTask,
} from "@enerthya/db";
import { logger } from "./log";
import { connectServerById } from "./server-runtime";

const TASK_TIMEOUT_MS = 10 * 60_000;
const SWEEP_INTERVAL_MS = 30_000;
const RUNNING_GRACE_MS = 30 * 60_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Runs one task command in the application's running container and records the
 * outcome on the row. A failure is stored, not thrown: the row is the receipt
 * and a retry of the same job would run the command twice.
 */
export async function runApplicationTask(taskId: string): Promise<void> {
  const db = getDb();
  const task = await selectApplicationTaskJob(db, taskId);
  if (!task) return;
  if (!task.enabled) {
    logger.info({ taskId }, "task is disabled; skipping");
    return;
  }

  const startedAt = new Date();
  await updateApplicationTask(db, taskId, {
    lastRunAt: startedAt,
    lastStatus: "running",
    lastError: null,
    updatedAt: startedAt,
  });

  let output: string | null = null;
  try {
    const runtime = await connectServerById(task.serverId);
    const containers = await listApplicationContainers(runtime.client, task.applicationId);
    const running = containers.find((container) => container.state === "running");
    if (!running) throw new Error("The application has no running container.");

    const result = await withTimeout(
      execCapture(runtime.client, running.id, ["sh", "-c", task.command], {
        maxBytes: 512 * 1024,
      }),
      TASK_TIMEOUT_MS,
      "The task took longer than 10 minutes and was abandoned.",
    );
    output = result.output.toString().slice(-4000);
    if (result.code !== 0) {
      throw new Error(
        `The command exited with code ${result.code}${output.trim() ? `: ${output.slice(-500)}` : "."}`,
      );
    }
    await updateApplicationTask(db, taskId, {
      lastStatus: "succeeded",
      lastOutput: output,
      lastError: null,
      updatedAt: new Date(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The task failed.";
    await updateApplicationTask(db, taskId, {
      lastStatus: "failed",
      lastOutput: output,
      lastError: message,
      updatedAt: new Date(),
    });
    logger.warn(
      { taskId, applicationId: task.applicationId, err: message },
      "application task failed",
    );
  }
}

/** Enqueues every enabled task whose next cron slot after the last enqueue has passed. */
export async function enqueueDueTasks(redisUrl: string, now = new Date()): Promise<string[]> {
  const db = getDb();
  const tasks = await selectEnabledTasks(db);
  const created: string[] = [];
  for (const task of tasks) {
    if (!isCronDue(task.schedule, task.lastEnqueuedAt, task.createdAt, now)) continue;
    await enqueueApplicationTaskJob(redisUrl, task.id);
    await markTaskEnqueued(db, task.id, now);
    created.push(task.id);
  }
  return created;
}

/** Marks tasks left in `running` by a dead worker as failed. */
export async function recoverInterruptedTasks(now = new Date()): Promise<number> {
  const db = getDb();
  const stale = await selectStaleRunningTasks(db, new Date(now.getTime() - RUNNING_GRACE_MS));
  for (const task of stale) {
    await updateApplicationTask(db, task.id, {
      lastStatus: "failed",
      lastError: "Interrupted before the task finished.",
      updatedAt: now,
    });
  }
  return stale.length;
}

export function startTaskScheduler(redisUrl: string, intervalMs = SWEEP_INTERVAL_MS): () => void {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const interrupted = await recoverInterruptedTasks();
      if (interrupted > 0) logger.warn({ count: interrupted }, "interrupted tasks marked failed");
      const created = await enqueueDueTasks(redisUrl);
      if (created.length > 0) logger.info({ count: created.length }, "tasks enqueued");
    } catch (error) {
      logger.error({ err: (error as Error).message }, "task sweep failed");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void sweep(), intervalMs);
  timer.unref();
  void sweep();
  return () => clearInterval(timer);
}
