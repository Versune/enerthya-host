import { beforeEach, describe, expect, it, vi } from "vitest";

const inOrganization = vi.fn();
const enqueue = vi.fn();
const removeRow = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/db")>();
  return {
    ...actual,
    getDb: () => ({}),
    projectInOrganization: (...args: unknown[]) => inOrganization(...args),
    removeProject: (...args: unknown[]) => removeRow(...args),
  };
});

vi.mock("@enerthya/core/queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/core/queue")>();
  return {
    ...actual,
    enqueueProjectRemoval: (...args: unknown[]) => enqueue(...args),
  };
});

const { deleteProject } = await import("@/lib/projects");
const { QueueUnavailableError } = await import("@/lib/databases");

describe("deleteProject", () => {
  beforeEach(() => {
    inOrganization.mockReset();
    enqueue.mockReset();
    removeRow.mockReset();
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
  });

  it("returns false and enqueues nothing for another organization's project", async () => {
    inOrganization.mockResolvedValue(false);
    await expect(deleteProject("org_1", "project_1")).resolves.toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("enqueues the removal with the owning organization", async () => {
    inOrganization.mockResolvedValue(true);
    enqueue.mockResolvedValue(undefined);
    await expect(deleteProject("org_1", "project_1")).resolves.toBe(true);
    expect(enqueue).toHaveBeenCalledWith("redis://127.0.0.1:6379", "project_1", "org_1");
  });

  it("maps an unreachable queue to QueueUnavailableError", async () => {
    inOrganization.mockResolvedValue(true);
    enqueue.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(deleteProject("org_1", "project_1")).rejects.toBeInstanceOf(QueueUnavailableError);
  });

  it("falls back to the row delete when no worker can exist", async () => {
    inOrganization.mockResolvedValue(true);
    delete process.env.REDIS_URL;
    removeRow.mockResolvedValue(true);
    await expect(deleteProject("org_1", "project_1")).resolves.toBe(true);
    expect(enqueue).not.toHaveBeenCalled();
    expect(removeRow).toHaveBeenCalledWith({}, "org_1", "project_1");
  });
});
