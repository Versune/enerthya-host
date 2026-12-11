import { beforeEach, describe, expect, it, vi } from "vitest";

const selectQueued = vi.fn();
const transition = vi.fn();
const markLost = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  selectQueuedDeploymentsBefore: (...args: unknown[]) => selectQueued(...args),
  transitionDeployment: (...args: unknown[]) => transition(...args),
  markDeploymentAttemptsLost: (...args: unknown[]) => markLost(...args),
}));

const { expireQueuedDeployments, failDeploymentJob } = await import("../src/deploy-recovery");

const NOW = new Date("2026-11-30T12:00:00Z");

describe("expireQueuedDeployments", () => {
  beforeEach(() => {
    selectQueued.mockReset().mockResolvedValue(["a", "b"]);
    transition.mockReset().mockImplementation(async (_db, id: string) => id === "a");
  });

  it("fails only the deployments still waiting after 30 minutes", async () => {
    await expect(expireQueuedDeployments(NOW, {} as never)).resolves.toEqual(["a"]);
    expect(selectQueued).toHaveBeenCalledExactlyOnceWith({}, new Date("2026-11-30T11:30:00Z"));
    expect(transition).toHaveBeenCalledTimes(2);
    expect(transition).toHaveBeenCalledWith(
      {},
      "a",
      ["queued"],
      "failed",
      expect.objectContaining({
        error: "The deploy queue did not pick this up within 30 minutes.",
      }),
    );
  });
});

describe("failDeploymentJob", () => {
  beforeEach(() => {
    transition.mockReset();
    markLost.mockReset().mockResolvedValue(undefined);
  });

  it("records the queue's failure on a deployment that is still in flight", async () => {
    transition.mockResolvedValue(true);

    await expect(
      failDeploymentJob("d1", "The deployment job failed: boom", {} as never, NOW),
    ).resolves.toBe(true);

    expect(transition).toHaveBeenCalledExactlyOnceWith(
      {},
      "d1",
      ["queued", "building", "deploying", "healthcheck"],
      "failed",
      { error: "The deployment job failed: boom", finishedAt: NOW },
    );
    expect(markLost).toHaveBeenCalledExactlyOnceWith({}, "d1");
  });

  it("touches nothing when the deployment already reached a terminal state", async () => {
    transition.mockResolvedValue(false);

    await expect(failDeploymentJob("d2", "boom", {} as never, NOW)).resolves.toBe(false);

    expect(markLost).not.toHaveBeenCalled();
  });
});
