import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const detectRuntimes = vi.fn();
const localRuntimeSocket = vi.fn();
const listenToChannel = vi.fn();
const notifyChannel = vi.fn();

vi.mock("@/lib/runtime", () => ({
  detectRuntimes: (...args: unknown[]) => detectRuntimes(...args),
  localRuntimeSocket: (...args: unknown[]) => localRuntimeSocket(...args),
}));
vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  listenToChannel: (...args: unknown[]) => listenToChannel(...args),
  notifyChannel: (...args: unknown[]) => notifyChannel(...args),
}));

const { probeLocalRuntime } = await import("@/lib/local-runtime");

function report(recommended: "docker" | "podman" | null) {
  return {
    platform: { system: "Linux", release: "6.8", machine: "x64", support: "native", note: "" },
    runtimes: [
      {
        name: recommended ?? "docker",
        path: recommended ?? "docker",
        available: true,
        version: "27.1.1",
        minimum: "24.0.0",
        rootless: false,
        usable: recommended !== null,
        reason: recommended ? "ready" : "docker 27.1.1 is not ready",
      },
    ],
    recommended,
  };
}

type OnMessage = (payload: string) => void;

describe("probeLocalRuntime", () => {
  beforeEach(() => {
    detectRuntimes.mockReset();
    localRuntimeSocket.mockReset();
    listenToChannel.mockReset();
    notifyChannel.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps the panel's own reading when the panel sees the runtime", async () => {
    detectRuntimes.mockResolvedValue(report("docker"));
    localRuntimeSocket.mockResolvedValue("/var/run/docker.sock");

    await expect(probeLocalRuntime()).resolves.toEqual({
      runtime: "docker",
      version: "27.1.1",
      socketPath: "/var/run/docker.sock",
      error: null,
    });
    expect(listenToChannel).not.toHaveBeenCalled();
  });

  it("takes the worker's answer when the panel cannot see a runtime", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://test");
    detectRuntimes.mockResolvedValue(report(null));
    localRuntimeSocket.mockResolvedValue(null);

    let onMessage: OnMessage | null = null;
    listenToChannel.mockImplementation((_url: string, _channel: string, handler: OnMessage) => {
      onMessage = handler;
      return { ready: Promise.resolve(), close: async () => undefined };
    });
    notifyChannel.mockImplementation(async (_db: unknown, _channel: string, payload: string) => {
      const { id } = JSON.parse(payload) as { id: string };
      const answer = {
        id,
        probe: {
          runtime: "podman",
          version: "5.2.0",
          socketPath: "/run/podman/podman.sock",
          error: null,
        },
      };
      const deliver = onMessage as OnMessage | null;
      queueMicrotask(() => deliver?.(JSON.stringify(answer)));
    });

    await expect(probeLocalRuntime({ workerTimeoutMs: 500 })).resolves.toEqual({
      runtime: "podman",
      version: "5.2.0",
      socketPath: "/run/podman/podman.sock",
      error: null,
    });
    expect(listenToChannel.mock.calls[0]?.[1]).toBe("runtime_probe");
    expect(notifyChannel.mock.calls[0]?.[1]).toBe("runtime_probe_request");
  });

  it("falls back to the panel's reading when no worker answers", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://test");
    detectRuntimes.mockResolvedValue(report(null));
    localRuntimeSocket.mockResolvedValue(null);
    listenToChannel.mockImplementation(() => ({
      ready: Promise.resolve(),
      close: async () => undefined,
    }));
    notifyChannel.mockResolvedValue(undefined);

    await expect(probeLocalRuntime({ workerTimeoutMs: 20 })).resolves.toEqual({
      runtime: null,
      version: null,
      socketPath: null,
      error: "No container runtime is usable on this machine.",
    });
  });
});
