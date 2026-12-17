import { beforeEach, describe, expect, it, vi } from "vitest";

const prune = vi.fn();
const pruneRuntime = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  pruneExpiredDeploymentLogs: (...args: unknown[]) => prune(...args),
  pruneExpiredRuntimeLogs: (...args: unknown[]) => pruneRuntime(...args),
}));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));

const { runLogRetention } = await import("../src/log-retention");

describe("log retention", () => {
  beforeEach(() => {
    prune.mockReset().mockResolvedValue(3);
    pruneRuntime.mockReset().mockResolvedValue(0);
  });

  it("prunes deployment logs for the current time and returns the count", async () => {
    const now = new Date("2026-12-17T00:00:00Z");
    await expect(runLogRetention(now)).resolves.toBe(3);
    expect(prune).toHaveBeenCalledWith({}, now);
    expect(pruneRuntime).toHaveBeenCalledWith({}, now);
  });
});
