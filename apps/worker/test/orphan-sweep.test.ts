import { beforeEach, describe, expect, it, vi } from "vitest";

const existingApplications = vi.fn();
const existingDatabases = vi.fn();
const inFlight = vi.fn();
const volumeNames = vi.fn();
const connect = vi.fn();
const listContainers = vi.fn();
const listVolumes = vi.fn();
const stop = vi.fn();
const removeVolume = vi.fn();

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectExistingApplicationIds: (...args: unknown[]) => existingApplications(...args),
  selectExistingDatabaseIds: (...args: unknown[]) => existingDatabases(...args),
  selectInFlightApplicationIds: (...args: unknown[]) => inFlight(...args),
  selectDatabaseVolumeNames: (...args: unknown[]) => volumeNames(...args),
  withAdvisoryLock: async (_db: unknown, _key: string, run: () => Promise<unknown>) => ({
    locked: true,
    value: await run(),
  }),
}));

vi.mock("@enerthya/core/runtime", () => ({
  connectRuntime: () => connect(),
  stopAndRemove: (...args: unknown[]) => stop(...args),
  removeVolume: (...args: unknown[]) => removeVolume(...args),
}));

const { sweepOrphanResources } = await import("../src/orphan-sweep");

const NOW = Date.parse("2026-11-30T12:00:00Z");
const old = new Date(NOW - 3_600_000).toISOString();
const young = new Date(NOW - 60_000).toISOString();
const container = (id: string, labels: Record<string, string>, created = old) => ({
  Id: id,
  Created: created,
  Labels: { "enerthya.managed": "true", ...labels },
});

describe("sweepOrphanResources", () => {
  beforeEach(() => {
    existingApplications.mockReset().mockResolvedValue(new Set());
    existingDatabases.mockReset().mockResolvedValue(new Set());
    inFlight.mockReset().mockResolvedValue(new Set());
    volumeNames.mockReset().mockResolvedValue(new Set());
    connect.mockReset().mockResolvedValue({ client: { listContainers, listVolumes } });
    listContainers.mockReset().mockResolvedValue([]);
    listVolumes.mockReset().mockResolvedValue({ Volumes: [] });
    stop.mockReset().mockResolvedValue(undefined);
    removeVolume.mockReset().mockResolvedValue(undefined);
  });

  it("removes old orphaned containers and volumes, keeping live ones", async () => {
    listContainers.mockResolvedValue([
      container("c-orphan", { "enerthya.application": "app-gone" }),
      container("c-living", { "enerthya.application": "app-live" }),
      container("c-inflight", { "enerthya.application": "app-deploying" }),
      container("c-young", { "enerthya.application": "app-gone" }, young),
      container("c-db", { "enerthya.database": "db-gone" }),
      container("c-verify", { "enerthya.verification": "b1" }),
    ]);
    existingApplications.mockResolvedValue(new Set(["app-live"]));
    inFlight.mockResolvedValue(new Set(["app-deploying"]));
    listVolumes.mockResolvedValue({
      Volumes: [
        { Name: "enerthya-db-orphan", CreatedAt: old },
        { Name: "enerthya-db-live", CreatedAt: old },
        { Name: "enerthya-db-young", CreatedAt: young },
        { Name: "other-volume", CreatedAt: old },
        {
          Name: "enerthya-db-stack-data",
          CreatedAt: old,
          Labels: { "enerthya.application": "app-live" },
        },
      ],
    });
    volumeNames.mockResolvedValue(new Set(["enerthya-db-live"]));

    const result = await sweepOrphanResources({ dryRun: false, now: NOW });

    expect(result.containers).toEqual(["c-orphan", "c-db"]);
    expect(result.volumes).toEqual(["enerthya-db-orphan"]);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(removeVolume).toHaveBeenCalledWith(expect.anything(), "enerthya-db-orphan");
  });

  it("only reports candidates in dry-run mode", async () => {
    listContainers.mockResolvedValue([container("c-orphan", { "enerthya.application": "gone" })]);
    const result = await sweepOrphanResources({ dryRun: true, now: NOW });
    expect(result.containers).toEqual(["c-orphan"]);
    expect(stop).not.toHaveBeenCalled();
    expect(removeVolume).not.toHaveBeenCalled();
  });

  it("does nothing without a runtime", async () => {
    connect.mockResolvedValue(null);
    await expect(sweepOrphanResources({ dryRun: false, now: NOW })).resolves.toEqual({
      containers: [],
      volumes: [],
    });
    expect(listContainers).not.toHaveBeenCalled();
  });
});
