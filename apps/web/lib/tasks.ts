import { randomUUID } from "node:crypto";
import { enqueueApplicationTaskJob } from "@enerthya/core/queue";
import {
  countApplicationTasks,
  deleteApplicationTask,
  findApplicationTask,
  getDb,
  insertApplicationTask,
  selectApplication,
  selectApplicationTasks,
  updateApplicationTask,
} from "@enerthya/db";
import { QueueUnavailableError } from "./databases";
import type { TaskInput } from "./validation/task";

export const MAX_APPLICATION_TASKS = 20;

export class TaskLimitError extends Error {}

export function listApplicationTasks(organizationId: string, applicationId: string) {
  return selectApplicationTasks(getDb(), organizationId, applicationId);
}

export async function createApplicationTask(
  organizationId: string,
  applicationId: string,
  input: TaskInput,
): Promise<string> {
  const db = getDb();
  if (!(await selectApplication(db, organizationId, applicationId))) {
    throw new Error("Application not found");
  }
  if ((await countApplicationTasks(db, applicationId)) >= MAX_APPLICATION_TASKS) {
    throw new TaskLimitError(`An application can have up to ${MAX_APPLICATION_TASKS} tasks.`);
  }
  const id = randomUUID();
  await insertApplicationTask(db, {
    id,
    applicationId,
    name: input.name,
    command: input.command,
    schedule: input.schedule,
  });
  return id;
}

export async function removeApplicationTask(
  organizationId: string,
  taskId: string,
): Promise<boolean> {
  const db = getDb();
  const task = await findApplicationTask(db, organizationId, taskId);
  if (!task) return false;
  await deleteApplicationTask(db, taskId);
  return true;
}

export async function setApplicationTaskEnabled(
  organizationId: string,
  taskId: string,
  enabled: boolean,
): Promise<boolean> {
  const db = getDb();
  const task = await findApplicationTask(db, organizationId, taskId);
  if (!task) return false;
  await updateApplicationTask(db, taskId, { enabled, updatedAt: new Date() });
  return true;
}

/** Queues one run of a task, whether or not its next cron slot is near. */
export async function requestApplicationTaskRun(
  organizationId: string,
  taskId: string,
): Promise<string> {
  const db = getDb();
  const task = await findApplicationTask(db, organizationId, taskId);
  if (!task) throw new Error("Task not found");
  if (!task.enabled) throw new Error("Enable the task before running it");

  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueApplicationTaskJob(redisUrl, taskId);
  } catch (error) {
    throw new QueueUnavailableError(
      error instanceof Error ? error.message : "The queue is unreachable.",
    );
  }
  return taskId;
}
