import { beforeEach, describe, expect, it, vi } from "vitest";

const connectRuntime = vi.fn();
const patchLocalServers = vi.fn();
const listenToChannel = vi.fn();
const notifyChannel = vi.fn();
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@enerthya/core/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/runtime")>()),
  connectRuntime: (...args: unknown[]) => connectRuntime(...args),
}));
vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  patchLocalServers: (...args: unknown[]) => patchLocalServers(...args),
  listenToChannel: (...args: unknown[]) => listenToChannel(...args),
  notifyChannel: (...args: unknown[]) => notifyChannel(...args),
}));
vi.mock("../src/log", () => ({ logger: log }));

const { probeLocalRuntime, publishLocalRuntime, startRuntimeProbeServer } = await import(
  "../src/runtime-probe-server"
);

const ready = {
  client: { info: async () => ({ ServerVersion: "27.1.1" }) },
  address: "/var/run/docker.sock",
  kind: "docker" as const,
};

describe("runtime probe", () => {
  beforeEach(() => {
    connectRuntime.mockReset();
    patchLocalServers.mockReset().mockResolvedValue(1);
    listenToChannel.mockReset();
    notifyChannel.mockReset().mockResolvedValue(undefined);
    log.error.mockReset();
  });

  it("reports the runtime the worker reaches", async () => {
    connectRuntime.mockResolvedValue(ready);

    await expect(probeLocalRuntime()).resolves.toEqual({
      runtime: "docker",
      version: "27.1.1",
      socketPath: "/var/run/docker.sock",
      error: null,
    });
  });

  it("says why when no runtime answered", async () => {
    connectRuntime.mockResolvedValue(null);

    await expect(probeLocalRuntime()).resolves.toEqual({
      runtime: null,
      version: null,
      socketPath: null,
      error: expect.stringContaining("No container runtime answered"),
    });
  });

  it("publishes the worker's reading to every local row", async () => {
    connectRuntime.mockResolvedValue(ready);

    await expect(publishLocalRuntime({} as never)).resolves.toBe(1);
    expect(patchLocalServers).toHaveBeenCalledExactlyOnceWith(
      {},
      {
        status: "ready",
        runtime: "docker",
        dockerVersion: "27.1.1",
        socketPath: "/var/run/docker.sock",
        lastProbeAt: expect.any(Date),
        lastProbeError: null,
        lastSeenAt: expect.any(Date),
        updatedAt: expect.any(Date),
      },
    );
  });

  it("answers a probe request on the channel with its id", async () => {
    connectRuntime.mockResolvedValue(ready);
    let onMessage: ((payload: string) => void) | null = null;
    listenToChannel.mockImplementation((_url: string, _channel: string, handler) => {
      onMessage = handler;
      return { ready: Promise.resolve(), close: async () => undefined };
    });

    startRuntimeProbeServer("postgres://test");
    expect(listenToChannel.mock.calls[0]?.[1]).toBe("runtime_probe_request");
    const deliver = onMessage as ((payload: string) => void) | null;
    deliver?.(JSON.stringify({ id: "req-1" }));

    await vi.waitFor(() => expect(notifyChannel).toHaveBeenCalled());
    const [db, channel, payload] = notifyChannel.mock.calls[0] as [unknown, string, string];
    expect(db).toEqual({});
    expect(channel).toBe("runtime_probe");
    expect(JSON.parse(payload)).toEqual({
      id: "req-1",
      probe: {
        runtime: "docker",
        version: "27.1.1",
        socketPath: "/var/run/docker.sock",
        error: null,
      },
    });
  });
});
