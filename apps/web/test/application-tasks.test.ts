import { beforeEach, describe, expect, it, vi } from "vitest";

const selectApplication = vi.fn();
const countTasks = vi.fn();
const insertTask = vi.fn();
const findTask = vi.fn();
const deleteTask = vi.fn();
const updateTask = vi.fn();
const enqueueTask = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectApplication: (...args: unknown[]) => selectApplication(...args),
  countApplicationTasks: (...args: unknown[]) => countTasks(...args),
  insertApplicationTask: (...args: unknown[]) => insertTask(...args),
  findApplicationTask: (...args: unknown[]) => findTask(...args),
  deleteApplicationTask: (...args: unknown[]) => deleteTask(...args),
  updateApplicationTask: (...args: unknown[]) => updateTask(...args),
}));
vi.mock("@enerthya/core/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/queue")>()),
  enqueueApplicationTaskJob: (...args: unknown[]) => enqueueTask(...args),
}));

const {
  createApplicationTask,
  MAX_APPLICATION_TASKS,
  removeApplicationTask,
  requestApplicationTaskRun,
  setApplicationTaskEnabled,
  TaskLimitError,
} = await import("@/lib/tasks");
const { QueueUnavailableError } = await import("@/lib/databases");

const input = { name: "Cleanup", schedule: "0 3 * * *", command: "node cleanup.js" };
const task = {
  id: "task-1",
  applicationId: "app_1",
  name: "Cleanup",
  command: "node cleanup.js",
  schedule: "0 3 * * *",
  enabled: true,
  lastRunAt: null,
  lastStatus: null,
  lastOutput: null,
  lastError: null,
  createdAt: new Date(),
};

describe("application tasks", () => {
  beforeEach(() => {
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
    selectApplication.mockReset().mockResolvedValue({ id: "app_1" });
    countTasks.mockReset().mockResolvedValue(0);
    insertTask.mockReset().mockResolvedValue(undefined);
    findTask.mockReset().mockResolvedValue(task);
    deleteTask.mockReset().mockResolvedValue(undefined);
    updateTask.mockReset().mockResolvedValue(undefined);
    enqueueTask.mockReset().mockResolvedValue(undefined);
  });

  it("stores a valid task for an application of the organization", async () => {
    const id = await createApplicationTask("org_1", "app_1", input);
    expect(insertTask).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ id, applicationId: "app_1", ...input, name: "Cleanup" }),
    );
  });

  it("refuses an unknown application and the task cap", async () => {
    selectApplication.mockResolvedValue(null);
    await expect(createApplicationTask("org_1", "app_1", input)).rejects.toThrow(
      "Application not found",
    );

    selectApplication.mockResolvedValue({ id: "app_1" });
    countTasks.mockResolvedValue(MAX_APPLICATION_TASKS);
    await expect(createApplicationTask("org_1", "app_1", input)).rejects.toBeInstanceOf(
      TaskLimitError,
    );
    expect(insertTask).not.toHaveBeenCalled();
  });

  it("only removes or toggles a task of the organization", async () => {
    findTask.mockResolvedValue(null);
    await expect(removeApplicationTask("org_1", "task-1")).resolves.toBe(false);
    await expect(setApplicationTaskEnabled("org_1", "task-1", false)).resolves.toBe(false);
    expect(deleteTask).not.toHaveBeenCalled();
    expect(updateTask).not.toHaveBeenCalled();
  });

  it("queues a run only when the task is enabled", async () => {
    findTask.mockResolvedValue({ ...task, enabled: false });
    await expect(requestApplicationTaskRun("org_1", "task-1")).rejects.toThrow(
      "Enable the task before running it",
    );
    expect(enqueueTask).not.toHaveBeenCalled();

    findTask.mockResolvedValue(task);
    await requestApplicationTaskRun("org_1", "task-1");
    expect(enqueueTask).toHaveBeenCalledWith("redis://127.0.0.1:6379", "task-1");
  });

  it("surfaces an unreachable queue", async () => {
    enqueueTask.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(requestApplicationTaskRun("org_1", "task-1")).rejects.toBeInstanceOf(
      QueueUnavailableError,
    );
  });
});
