import { beforeEach, describe, expect, it, vi } from "vitest";

const serving = vi.fn();
const insertApplications = vi.fn();
const insertHost = vi.fn();
const connect = vi.fn();
const collect = vi.fn();
const remoteServers = vi.fn();
const insertServers = vi.fn();
const runCommand = vi.fn();

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectServingContainers: () => serving(),
  insertApplicationMetrics: (_db: unknown, ...args: unknown[]) => insertApplications(...args),
  insertHostMetric: (_db: unknown, ...args: unknown[]) => insertHost(...args),
  selectReadyRemoteServers: () => remoteServers(),
  insertServerMetrics: (_db: unknown, ...args: unknown[]) => insertServers(...args),
  deleteMetricsBefore: vi.fn(),
}));
vi.mock("../src/server-runtime", () => ({
  connectContainerHost: (containerId: string) => connect(containerId),
  serverTransport: (server: { id: string }) => server,
}));
vi.mock("../src/host-stats-server", () => ({ collectHostStats: () => collect() }));
vi.mock("@enerthya/core/transport", () => ({
  runServerCommand: (target: { id: string }) => runCommand(target.id),
}));
// The parser has its own tests; here a server answers with the sample itself.
vi.mock("@enerthya/core/host-stats", () => ({
  REMOTE_HOST_STATS_COMMAND: "read the host",
  parseRemoteHostStats: (text: string) => JSON.parse(text),
}));

const { recordMetrics } = await import("../src/metric-recorder");

const now = new Date("2026-12-14T03:07:42.500Z");
const minute = new Date("2026-12-14T03:07:00.000Z");

/** A runtime that answers the stats call with one payload. */
const answering = (payload: unknown) => ({
  client: { getContainer: () => ({ stats: async () => payload }) },
});
const busy = {
  cpu_stats: { cpu_usage: { total_usage: 300 }, system_cpu_usage: 2_000, online_cpus: 2 },
  precpu_stats: { cpu_usage: { total_usage: 100 }, system_cpu_usage: 1_000 },
  memory_stats: { usage: 64, limit: 512 },
};

describe("recordMetrics", () => {
  beforeEach(() => {
    vi.useRealTimers();
    serving.mockReset().mockResolvedValue([]);
    insertApplications.mockReset().mockResolvedValue(undefined);
    insertHost.mockReset().mockResolvedValue(undefined);
    connect.mockReset().mockResolvedValue(answering(busy));
    collect.mockReset().mockResolvedValue({ cpuPercent: 5, memoryUsed: 10, memoryTotal: 20 });
    remoteServers.mockReset().mockResolvedValue([]);
    insertServers.mockReset().mockResolvedValue(undefined);
    runCommand.mockReset();
  });

  it("stores each remote server under the minute", async () => {
    remoteServers.mockResolvedValue([{ id: "srv-1" }]);
    runCommand.mockResolvedValue(
      JSON.stringify({ cpuPercent: 12, memoryUsed: 300, memoryTotal: 1_000 }),
    );
    await recordMetrics(now);
    expect(insertServers).toHaveBeenCalledWith(minute, [
      { serverId: "srv-1", cpuPercent: 12, memoryUsed: 300, memoryLimit: 1_000 },
    ]);
  });

  it("leaves a gap for a remote server that refuses or never answers", async () => {
    vi.useFakeTimers();
    remoteServers.mockResolvedValue([{ id: "refused" }, { id: "silent" }, { id: "well" }]);
    runCommand.mockImplementation((id: string) => {
      if (id === "refused") return Promise.reject(new Error("connect ECONNREFUSED"));
      if (id === "silent") return new Promise(() => {});
      return Promise.resolve(JSON.stringify({ cpuPercent: 1, memoryUsed: 2, memoryTotal: 4 }));
    });
    const done = recordMetrics(now);
    await vi.advanceTimersByTimeAsync(15_000);
    await done;
    const stored = insertServers.mock.calls[0]?.[1] as { serverId: string }[];
    expect(stored.map((row) => row.serverId)).toEqual(["well"]);
  });

  it("stores the machine and each application under the minute", async () => {
    serving.mockResolvedValue([{ applicationId: "app-1", containerId: "c-1" }]);
    await recordMetrics(now);
    expect(insertHost).toHaveBeenCalledWith(minute, {
      cpuPercent: 5,
      memoryUsed: 10,
      memoryLimit: 20,
    });
    expect(insertApplications).toHaveBeenCalledWith(minute, [
      { applicationId: "app-1", cpuPercent: 40, memoryUsed: 64, memoryLimit: 512 },
    ]);
  });

  it("stores nothing for a container that is stopped", async () => {
    serving.mockResolvedValue([{ applicationId: "app-1", containerId: "c-1" }]);
    connect.mockResolvedValue(answering({ cpu_stats: {}, precpu_stats: {}, memory_stats: {} }));
    await recordMetrics(now);
    expect(insertApplications).toHaveBeenCalledWith(minute, []);
  });

  it("measures the others when one host refuses and another never answers", async () => {
    vi.useFakeTimers();
    serving.mockResolvedValue([
      { applicationId: "refused", containerId: "c-refused" },
      { applicationId: "silent", containerId: "c-silent" },
      { applicationId: "well", containerId: "c-well" },
    ]);
    connect.mockImplementation((id: string) => {
      if (id === "c-refused") return Promise.reject(new Error("connect ECONNREFUSED"));
      if (id === "c-silent") return new Promise(() => {});
      return Promise.resolve(answering(busy));
    });
    const done = recordMetrics(now);
    await vi.advanceTimersByTimeAsync(15_000);
    await done;
    const stored = insertApplications.mock.calls[0]?.[1] as { applicationId: string }[];
    expect(stored.map((row) => row.applicationId)).toEqual(["well"]);
  });

  it("stores the applications even when the machine cannot be read", async () => {
    serving.mockResolvedValue([{ applicationId: "app-1", containerId: "c-1" }]);
    collect.mockRejectedValue(new Error("no /proc"));
    await expect(recordMetrics(now)).rejects.toThrow("no /proc");
    expect(insertApplications).toHaveBeenCalledTimes(1);
  });
});
