import { beforeEach, describe, expect, it, vi } from "vitest";

const selectJob = vi.fn();
const updateTask = vi.fn(async (_db: unknown, _id: string, _patch: unknown) => undefined);
const enabledTasks = vi.fn();
const markEnqueued = vi.fn(async (_db: unknown, _id: string, _at: Date) => undefined);
const staleTasks = vi.fn();
const connectServer = vi.fn();
const listContainers = vi.fn();
const execCapture = vi.fn();
const enqueueTask = vi.fn(async (_redis: string, _taskId: string) => undefined);

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectApplicationTaskJob: (db: unknown, id: string) => selectJob(db, id),
  updateApplicationTask: (db: unknown, id: string, patch: unknown) => updateTask(db, id, patch),
  selectEnabledTasks: (db: unknown) => enabledTasks(db),
  markTaskEnqueued: (db: unknown, id: string, at: Date) => markEnqueued(db, id, at),
  selectStaleRunningTasks: (db: unknown, before: Date) => staleTasks(db, before),
}));
vi.mock("@enerthya/core/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/queue")>()),
  enqueueApplicationTaskJob: (redisUrl: string, taskId: string) => enqueueTask(redisUrl, taskId),
}));
vi.mock("@enerthya/core/runtime", () => ({
  listApplicationContainers: (client: unknown, id: string) => listContainers(client, id),
  execCapture: (client: unknown, id: string, command: string[], options: unknown) =>
    execCapture(client, id, command, options),
}));
vi.mock("../src/server-runtime", () => ({
  connectServerById: (id: string | null) => connectServer(id),
}));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { enqueueDueTasks, recoverInterruptedTasks, runApplicationTask } = await import(
  "../src/tasks"
);

const job = {
  id: "task-1",
  applicationId: "app-1",
  applicationName: "Shop",
  organizationId: "org-1",
  serverId: null,
  name: "Cleanup",
  command: "node cleanup.js",
  enabled: true,
};

describe("runApplicationTask", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectJob.mockReset().mockResolvedValue(job);
    updateTask.mockReset().mockResolvedValue(undefined);
    connectServer.mockReset().mockResolvedValue({ client: {} });
    listContainers.mockReset().mockResolvedValue([{ id: "c1", state: "running", labels: {} }]);
    execCapture.mockReset();
  });

  it("runs the command in the running container and stores its output", async () => {
    execCapture.mockResolvedValue({ code: 0, output: Buffer.from("cleaned 3 rows\n") });

    await runApplicationTask("task-1");

    expect(listContainers).toHaveBeenCalledWith({}, "app-1");
    expect(execCapture).toHaveBeenCalledWith({}, "c1", ["sh", "-c", "node cleanup.js"], {
      maxBytes: 512 * 1024,
    });
    expect(updateTask).toHaveBeenCalledWith(
      expect.anything(),
      "task-1",
      expect.objectContaining({
        lastStatus: "succeeded",
        lastOutput: "cleaned 3 rows\n",
        lastError: null,
      }),
    );
  });

  it("records a failed command with its exit code", async () => {
    execCapture.mockResolvedValue({ code: 2, output: Buffer.from("boom\n") });

    await runApplicationTask("task-1");

    expect(updateTask).toHaveBeenCalledWith(
      expect.anything(),
      "task-1",
      expect.objectContaining({
        lastStatus: "failed",
        lastError: expect.stringContaining("exited with code 2"),
      }),
    );
  });

  it("fails clearly when the application has no running container", async () => {
    listContainers.mockResolvedValue([{ id: "c1", state: "exited", labels: {} }]);

    await runApplicationTask("task-1");

    expect(execCapture).not.toHaveBeenCalled();
    expect(updateTask).toHaveBeenCalledWith(
      expect.anything(),
      "task-1",
      expect.objectContaining({
        lastStatus: "failed",
        lastError: "The application has no running container.",
      }),
    );
  });

  it("skips a disabled task", async () => {
    selectJob.mockResolvedValue({ ...job, enabled: false });
    await runApplicationTask("task-1");
    expect(connectServer).not.toHaveBeenCalled();
    expect(updateTask).not.toHaveBeenCalled();
  });
});

describe("task scheduler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enqueues tasks whose cron slot has passed and records the enqueue", async () => {
    const now = new Date("2026-12-17T03:00:00Z");
    enabledTasks.mockResolvedValue([
      {
        id: "due",
        schedule: "0 3 * * *",
        createdAt: new Date("2026-12-16T00:00:00Z"),
        lastEnqueuedAt: null,
        enabled: true,
      },
      {
        id: "fresh",
        schedule: "0 3 * * *",
        createdAt: new Date("2026-12-16T00:00:00Z"),
        lastEnqueuedAt: new Date("2026-12-17T03:00:00Z"),
        enabled: true,
      },
    ]);

    await expect(enqueueDueTasks("redis://queue", now)).resolves.toEqual(["due"]);
    expect(enqueueTask).toHaveBeenCalledExactlyOnceWith("redis://queue", "due");
    expect(markEnqueued).toHaveBeenCalledExactlyOnceWith({}, "due", now);
  });

  it("marks tasks left running by a dead worker as failed", async () => {
    staleTasks.mockResolvedValue([{ id: "stuck" }]);
    await expect(recoverInterruptedTasks(new Date("2026-12-17T12:00:00Z"))).resolves.toBe(1);
    expect(updateTask).toHaveBeenCalledWith(
      expect.anything(),
      "stuck",
      expect.objectContaining({ lastStatus: "failed" }),
    );
  });
});
