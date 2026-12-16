import { beforeEach, describe, expect, it, vi } from "vitest";

const existingApplications = vi.fn();
const existingDatabases = vi.fn();
const inFlight = vi.fn();
const volumeNames = vi.fn();
const connect = vi.fn();
const listContainers = vi.fn();
const listVolumes = vi.fn();
const listImages = vi.fn();
const getImage = vi.fn();
const stop = vi.fn();
const removeVolume = vi.fn();
const remoteServers = vi.fn();
const connectHost = vi.fn();
const locks: string[] = [];

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectExistingApplicationIds: (...args: unknown[]) => existingApplications(...args),
  selectExistingDatabaseIds: (...args: unknown[]) => existingDatabases(...args),
  selectInFlightApplicationIds: (...args: unknown[]) => inFlight(...args),
  selectDatabaseVolumeNames: (...args: unknown[]) => volumeNames(...args),
  selectReadyRemoteServers: () => remoteServers(),
  withAdvisoryLock: async (_db: unknown, key: string, run: () => Promise<unknown>) => {
    locks.push(key);
    return { locked: true, value: await run() };
  },
}));

vi.mock("../src/server-runtime", () => ({
  connectHost: (...args: unknown[]) => connectHost(...args),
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
    connect
      .mockReset()
      .mockResolvedValue({ client: { listContainers, listVolumes, listImages, getImage } });
    listContainers.mockReset().mockResolvedValue([]);
    listVolumes.mockReset().mockResolvedValue({ Volumes: [] });
    listImages.mockReset().mockResolvedValue([]);
    getImage.mockReset();
    stop.mockReset().mockResolvedValue(undefined);
    removeVolume.mockReset().mockResolvedValue(undefined);
    remoteServers.mockReset().mockResolvedValue([]);
    connectHost.mockReset();
    locks.length = 0;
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
      images: [],
    });
    expect(listContainers).not.toHaveBeenCalled();
  });

  it("sweeps each ready remote server under its own lock", async () => {
    const remoteList = vi
      .fn()
      .mockResolvedValue([container("c-remote", { "enerthya.application": "app-gone" })]);
    const remoteStopped = vi.fn();
    remoteServers.mockResolvedValue([{ id: "srv-1" }]);
    connectHost.mockResolvedValue({
      client: {
        listContainers: remoteList,
        listVolumes: async () => ({ Volumes: [] }),
        listImages: async () => [],
      },
    });
    stop.mockImplementation(async (client: { listContainers: unknown }) => {
      if (client.listContainers === remoteList) remoteStopped();
    });

    const result = await sweepOrphanResources({ dryRun: false, now: NOW });

    expect(locks).toEqual(["orphan-sweep", "orphan-sweep:srv-1"]);
    expect(result.containers).toEqual(["c-remote"]);
    expect(remoteStopped).toHaveBeenCalledOnce();
  });

  it("skips a remote server that does not answer and keeps going", async () => {
    remoteServers.mockResolvedValue([{ id: "srv-down" }, { id: "srv-up" }]);
    connectHost
      .mockRejectedValueOnce(new Error("Could not reach it over SSH"))
      .mockResolvedValueOnce({
        client: {
          listContainers: async () => [container("c-up", { "enerthya.application": "gone" })],
          listVolumes: async () => ({ Volumes: [] }),
          listImages: async () => [],
        },
      });

    const result = await sweepOrphanResources({ dryRun: true, now: NOW });

    expect(locks).toEqual(["orphan-sweep", "orphan-sweep:srv-up"]);
    expect(result.containers).toEqual(["c-up"]);
  });

  it("removes only the worker's images of an application that no longer exists", async () => {
    const OLD = Math.floor((NOW - 25 * 3_600_000) / 1000);
    const YOUNG = Math.floor((NOW - 3_600_000) / 1000);
    const removed: string[] = [];
    getImage.mockImplementation((reference: string) => ({
      remove: async () => {
        if (reference === "enerthya/shop:555555555555")
          throw new Error("conflict: image is in use");
        removed.push(reference);
      },
    }));
    listImages.mockResolvedValue([
      {
        Id: "i1",
        RepoTags: ["enerthya/shop:111111111111"],
        Labels: { "enerthya.application": "app-gone" },
        Created: OLD,
      },
      {
        Id: "i2",
        RepoTags: ["enerthya/shop:222222222222"],
        Labels: { "enerthya.application": "app-gone" },
        Created: YOUNG,
      },
      {
        Id: "i3",
        RepoTags: ["enerthya/shop:333333333333"],
        Labels: { "enerthya.application": "app-live" },
        Created: OLD,
      },
      { Id: "i4", RepoTags: ["enerthya/shop:444444444444"], Labels: {}, Created: OLD },
      // A tag somebody added to a built image: only the worker's own tag goes.
      {
        Id: "i5",
        RepoTags: ["shop:latest", "enerthya/shop:555555555555"],
        Labels: { "enerthya.application": "app-gone" },
        Created: OLD,
      },
      {
        Id: "i6",
        RepoTags: ["nginx:1.28"],
        Labels: { "enerthya.application": "app-gone" },
        Created: OLD,
      },
      // Left untagged: only its own id can reach it.
      { Id: "i7", RepoTags: null, Labels: { "enerthya.application": "app-gone" }, Created: OLD },
    ]);
    existingApplications.mockResolvedValue(new Set(["app-live"]));

    const result = await sweepOrphanResources({ dryRun: false, now: NOW });

    expect(result.images).toEqual(["enerthya/shop:111111111111", "i7"]);
    expect(removed).toEqual(["enerthya/shop:111111111111", "i7"]);
    expect(getImage).not.toHaveBeenCalledWith("enerthya/shop:333333333333");
    expect(getImage).not.toHaveBeenCalledWith("enerthya/shop:444444444444");
    expect(getImage).not.toHaveBeenCalledWith("nginx:1.28");
    // A host that refuses one image does not stop the sweep of the next.
    expect(getImage).toHaveBeenCalledWith("enerthya/shop:555555555555");
  });

  it("only reports orphaned images in dry-run mode", async () => {
    const OLD = Math.floor((NOW - 25 * 3_600_000) / 1000);
    listImages.mockResolvedValue([
      {
        Id: "i1",
        RepoTags: ["enerthya/shop:111111111111"],
        Labels: { "enerthya.application": "app-gone" },
        Created: OLD,
      },
    ]);
    const result = await sweepOrphanResources({ dryRun: true, now: NOW });
    expect(result.images).toEqual(["enerthya/shop:111111111111"]);
    expect(getImage).not.toHaveBeenCalled();
  });

  it("leaves an image the host did not date, and goes on when images cannot be listed", async () => {
    const OLD = Math.floor((NOW - 25 * 3_600_000) / 1000);
    getImage.mockImplementation(() => ({ remove: async () => undefined }));
    listImages.mockResolvedValue([
      {
        Id: "i1",
        RepoTags: ["enerthya/shop:111111111111"],
        Labels: { "enerthya.application": "app-gone" },
      },
      {
        Id: "i2",
        RepoTags: ["enerthya/shop:222222222222"],
        Labels: { "enerthya.application": "app-gone" },
        Created: OLD,
      },
    ]);
    existingApplications.mockResolvedValue(new Set());
    const result = await sweepOrphanResources({ dryRun: false, now: NOW });
    expect(result.images).toEqual(["enerthya/shop:222222222222"]);

    listImages.mockRejectedValue(new Error("the daemon said no"));
    listContainers.mockResolvedValue([container("c-orphan", { "enerthya.application": "gone" })]);
    const partial = await sweepOrphanResources({ dryRun: true, now: NOW });
    expect(partial.containers).toEqual(["c-orphan"]);
    expect(partial.images).toEqual([]);
  });
});
