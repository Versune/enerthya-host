import { beforeEach, describe, expect, it, vi } from "vitest";

const inFlight = vi.fn();
const insert = vi.fn();
const enqueue = vi.fn();
const lock = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/db")>();
  return {
    ...actual,
    getDb: () => ({}),
    applicationInOrganization: async () => true,
    // No server row: every application in this test deploys to this machine.
    selectApplicationServer: async () => null,
    countInFlightDeployments: (...args: unknown[]) => inFlight(...args),
    insertDeployment: (...args: unknown[]) => insert(...args),
    transitionDeployment: async () => undefined,
    withAdvisoryLock: (...args: unknown[]) => lock(...args),
  };
});

vi.mock("@enerthya/core/queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/core/queue")>();
  return { ...actual, enqueueDeployment: (...args: unknown[]) => enqueue(...args) };
});

const { startDeployment, DeploymentQuotaError } = await import("@/lib/deployments");

describe("deployment admission", () => {
  beforeEach(() => {
    inFlight.mockReset();
    insert.mockReset();
    enqueue.mockReset();
    lock.mockReset();
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
    lock.mockImplementation(
      async (
        _db: unknown,
        _key: string,
        run: () => Promise<unknown>,
      ): Promise<{ locked: boolean; value: unknown }> => ({
        locked: true,
        value: await run(),
      }),
    );
    insert.mockResolvedValue(undefined);
    enqueue.mockResolvedValue(undefined);
  });

  it("admits the first deployment of an organization", async () => {
    inFlight.mockResolvedValue(0);
    await expect(startDeployment("org_1", "app_1")).resolves.toEqual(expect.any(String));
    expect(insert).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it("refuses a second in-flight deployment for the same organization", async () => {
    inFlight.mockResolvedValue(1);
    await expect(startDeployment("org_1", "app_2")).rejects.toBeInstanceOf(DeploymentQuotaError);
    expect(insert).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("refuses when another request holds the admission lock", async () => {
    lock.mockResolvedValue({ locked: false });
    await expect(startDeployment("org_1", "app_1")).rejects.toBeInstanceOf(DeploymentQuotaError);
  });
});
