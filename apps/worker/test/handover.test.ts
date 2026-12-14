import { beforeEach, describe, expect, it, vi } from "vitest";

const serving = vi.fn();
const events: string[] = [];

vi.mock("@enerthya/db", () => ({ selectServingDeployment: () => serving() }));
vi.mock("@enerthya/core/runtime", () => ({
  stopAndRemove: async (_client: unknown, id: string) => {
    events.push(`remove:${id}`);
  },
}));

const { letRequestsFinish, pausePreviousVersion, resumePreviousVersion } = await import(
  "../src/handover"
);

type Container = { Id: string; State: string; Created: number; Labels: Record<string, string> };
let containers: Container[] = [];
let stopError: unknown = null;

const client = {
  listContainers: async () => [...containers],
  getContainer: (id: string) => ({
    stop: async () => {
      if (stopError) throw stopError;
      events.push(`stop:${id}`);
    },
    start: async () => {
      events.push(`start:${id}`);
    },
  }),
} as never;

const container = (Id: string, deployment: string, State: string, Created: number): Container => ({
  Id,
  State,
  Created,
  Labels: { "enerthya.deployment": deployment },
});
const log = async () => undefined;

describe("handover of an application that keeps data", () => {
  beforeEach(() => {
    events.length = 0;
    stopError = null;
    serving.mockReset().mockResolvedValue("dep-old");
    containers = [
      container("old-web", "dep-old", "running", 20),
      container("old-db", "dep-old", "running", 10),
      container("new-db", "dep-new", "running", 30),
    ];
  });

  it("stops the previous version, dependents first, and keeps its containers", async () => {
    await pausePreviousVersion(client, "app", "dep-new", log);
    expect(events).toEqual(["stop:old-web", "stop:old-db"]);
  });

  it("does not go on when the previous version refuses to stop", async () => {
    stopError = Object.assign(new Error("cannot stop"), { statusCode: 500 });
    await expect(pausePreviousVersion(client, "app", "dep-new", log)).rejects.toThrow();
    stopError = Object.assign(new Error("already stopped"), { statusCode: 304 });
    await expect(pausePreviousVersion(client, "app", "dep-new", log)).resolves.toBeUndefined();
  });

  it("removes the failed version before starting the previous one, dependencies first", async () => {
    containers = containers.map((entry) =>
      entry.Labels["enerthya.deployment"] === "dep-old" ? { ...entry, State: "exited" } : entry,
    );
    expect(await resumePreviousVersion({} as never, client, "app", "dep-new", log)).toBe(true);
    expect(events).toEqual(["remove:new-db", "start:old-db", "start:old-web"]);
  });

  it("leaves everything alone when the previous version never stopped, or never existed", async () => {
    expect(await resumePreviousVersion({} as never, client, "app", "dep-new", log)).toBe(false);
    serving.mockResolvedValue(null);
    expect(await resumePreviousVersion({} as never, client, "app", "dep-new", log)).toBe(false);
    expect(events).toEqual([]);
  });
});

describe("requests the previous version is still answering", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    return () => vi.useRealTimers();
  });

  it("waits while a previous container is running", async () => {
    containers = [
      container("old-web", "dep-old", "running", 10),
      container("new-web", "dep-new", "running", 20),
    ];
    let done = false;
    const waiting = letRequestsFinish(client, "app", new Set(["new-web"]), log).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(4_900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await waiting;
    expect(done).toBe(true);
  });

  it("does not wait on a first deployment, nor for a version that already stopped", async () => {
    containers = [container("new-web", "dep-new", "running", 20)];
    await letRequestsFinish(client, "app", new Set(["new-web"]), log);
    containers.push(container("old-web", "dep-old", "exited", 10));
    await letRequestsFinish(client, "app", new Set(["new-web"]), log);
    expect(vi.getTimerCount()).toBe(0);
  });
});
