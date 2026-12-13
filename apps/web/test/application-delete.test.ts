import { beforeEach, describe, expect, it, vi } from "vitest";

const inOrganization = vi.fn();
const enqueue = vi.fn();
const removeRow = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/db")>();
  return {
    ...actual,
    getDb: () => ({}),
    applicationInOrganization: (...args: unknown[]) => inOrganization(...args),
    removeApplication: (...args: unknown[]) => removeRow(...args),
  };
});

vi.mock("@enerthya/core/queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/core/queue")>();
  return {
    ...actual,
    enqueueApplicationRemoval: (...args: unknown[]) => enqueue(...args),
  };
});

const { deleteApplication } = await import("@/lib/applications");
const { QueueUnavailableError } = await import("@/lib/databases");

describe("deleteApplication", () => {
  beforeEach(() => {
    inOrganization.mockReset();
    enqueue.mockReset();
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
  });

  it("returns false and enqueues nothing for another organization's application", async () => {
    inOrganization.mockResolvedValue(false);
    await expect(deleteApplication("org_1", "app_1")).resolves.toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("enqueues the removal with the organization that owns the row", async () => {
    inOrganization.mockResolvedValue(true);
    enqueue.mockResolvedValue(undefined);
    await expect(deleteApplication("org_1", "app_1")).resolves.toBe(true);
    expect(enqueue).toHaveBeenCalledWith("redis://127.0.0.1:6379", "app_1", "org_1", {});
  });

  it("asks the worker to destroy the data only when told to", async () => {
    inOrganization.mockResolvedValue(true);
    enqueue.mockResolvedValue(undefined);
    await deleteApplication("org_1", "app_1", { deleteData: true });
    expect(enqueue).toHaveBeenCalledWith("redis://127.0.0.1:6379", "app_1", "org_1", {
      deleteData: true,
    });
  });

  it("surfaces an unreachable queue as QueueUnavailableError", async () => {
    inOrganization.mockResolvedValue(true);
    enqueue.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(deleteApplication("org_1", "app_1")).rejects.toBeInstanceOf(QueueUnavailableError);
  });

  it("falls back to the synchronous row delete when no worker can exist", async () => {
    inOrganization.mockResolvedValue(true);
    delete process.env.REDIS_URL;
    removeRow.mockResolvedValue(true);
    await expect(deleteApplication("org_1", "app_1")).resolves.toBe(true);
    expect(enqueue).not.toHaveBeenCalled();
    expect(removeRow).toHaveBeenCalledWith({}, "org_1", "app_1");
  });
});
