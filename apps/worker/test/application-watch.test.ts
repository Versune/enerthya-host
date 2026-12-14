import { beforeEach, describe, expect, it, vi } from "vitest";

const serving = vi.fn();
const deploying = vi.fn();
const inspect = vi.fn();
const down = vi.fn();
const recovered = vi.fn();
const high = vi.fn();
const fine = vi.fn();
const windows = vi.fn();
const host = vi.fn();
const why = vi.fn();

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectServingContainers: () => serving(),
  selectInFlightApplicationIds: () => deploying(),
  selectMemoryWindows: () => windows(),
  selectHostMemory: () => host(),
}));
vi.mock("../src/server-runtime", () => ({
  connectContainerHost: async () => ({
    client: { getContainer: () => ({ inspect: () => inspect() }) },
  }),
}));
vi.mock("@enerthya/core/runtime", () => ({ whyContainerStopped: () => why() }));
vi.mock("../src/notify", () => ({
  notifyApplicationDown: async (app: unknown, detail: string) => down(app, detail),
  notifyApplicationRecovery: async (id: string) => recovered(id),
  notifyMemoryHigh: async (target: unknown, detail: string) => high(target, detail),
  notifyMemoryRecovery: async (target: string) => fine(target),
}));

const { watchContainers, watchMemory } = await import("../src/application-watch");

const state = (Running: boolean, RestartCount = 0) => ({
  State: { Running, Restarting: false },
  RestartCount,
});
const app = { applicationId: "app-1", applicationName: "Storefront", containerId: "c-1" };
const minutes = async (count: number, from = 0) => {
  for (let n = 0; n < count; n += 1) await watchContainers((from + n) * 60_000);
};

describe("watchContainers", () => {
  beforeEach(async () => {
    for (const mock of [serving, deploying, inspect, down, recovered, why]) mock.mockReset();
    // Nothing served: what an earlier test left behind is forgotten.
    serving.mockResolvedValue([]);
    deploying.mockResolvedValue(new Set());
    await watchContainers();
    serving.mockResolvedValue([app]);
    inspect.mockResolvedValue(state(true));
    why.mockResolvedValue({ outOfMemory: false, exitCode: 1 });
  });

  it("reports an application that stays down, once, with the reason", async () => {
    inspect.mockResolvedValue(state(false, 7));
    await minutes(2);
    expect(down).not.toHaveBeenCalled();
    await minutes(10, 2);
    expect(down).toHaveBeenCalledExactlyOnceWith(
      { id: "app-1", name: "Storefront" },
      "It keeps stopping, and was started again 7 times. The last exit code was 1.",
    );
  });

  it("says when it was the memory, and when the container is gone", async () => {
    inspect.mockResolvedValue(state(false, 2));
    why.mockResolvedValue({ outOfMemory: true, exitCode: 137 });
    await minutes(3);
    expect(down.mock.calls[0]?.[1]).toContain("ran out of memory");

    down.mockReset();
    serving.mockResolvedValue([{ ...app, containerId: "c-2" }]);
    inspect.mockRejectedValue(Object.assign(new Error("no such container"), { statusCode: 404 }));
    await minutes(3);
    expect(down.mock.calls[0]?.[1]).toContain("no longer exists");
  });

  it("keeps quiet during a deployment, and starts over after it", async () => {
    inspect.mockResolvedValue(state(false));
    await minutes(2);
    deploying.mockResolvedValue(new Set(["app-1"]));
    await minutes(5, 2);
    deploying.mockResolvedValue(new Set());
    await minutes(2, 7);
    expect(down).not.toHaveBeenCalled();
  });

  it("does not blame an application for a server that does not answer", async () => {
    inspect.mockRejectedValue(new Error("connect ETIMEDOUT"));
    await minutes(10);
    expect(down).not.toHaveBeenCalled();
    expect(recovered).not.toHaveBeenCalled();
  });

  it("records the recovery once, so the next failure is news again", async () => {
    inspect.mockResolvedValue(state(false));
    await minutes(3);
    inspect.mockResolvedValue(state(true, 1));
    await minutes(10, 3);
    expect(recovered).toHaveBeenCalledExactlyOnceWith("app-1");
    inspect.mockResolvedValue(state(false, 1));
    await minutes(4, 13);
    expect(down).toHaveBeenCalledTimes(2);
  });
});

describe("watchMemory", () => {
  const full = {
    samples: 10,
    lowest: 0.92,
    highest: 0.97,
    used: 497 * 1024 ** 2,
    limit: 512 * 1024 ** 2,
  };
  beforeEach(() => {
    for (const mock of [windows, host, high, fine]) mock.mockReset();
    windows.mockResolvedValue([]);
    host.mockResolvedValue(null);
  });

  it("names the application and how much it uses", async () => {
    windows.mockResolvedValue([{ applicationId: "app-1", applicationName: "Storefront", ...full }]);
    await watchMemory();
    expect(high).toHaveBeenCalledExactlyOnceWith(
      { id: "app-1", name: "Storefront" },
      expect.stringContaining("497 of 512 MB"),
    );
  });

  it("reports the machine apart, and its recovery once", async () => {
    host.mockResolvedValue(full);
    await watchMemory();
    expect(high).toHaveBeenCalledExactlyOnceWith("host", expect.any(String));
    host.mockResolvedValue({ ...full, lowest: 0.4, highest: 0.5 });
    await watchMemory();
    await watchMemory();
    expect(fine).toHaveBeenCalledExactlyOnceWith("host");
  });
});
