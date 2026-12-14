import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const recorded: Record<string, unknown>[] = [];
const state = {
  server: null as Record<string, unknown> | null,
  connectError: null as Error | null,
  publishError: null as Error | null,
};

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectProxyServer: async () => state.server,
  selectProxyServers: async () => (state.server ? [state.server] : []),
  selectDomainRoutes: async (_db: unknown, id: string) => {
    calls.push(`routes:${id}`);
    return [{ hostname: "shop.example.com", port: 32001 }];
  },
  updateDeploymentPorts: async (_db: unknown, ports: { port: number }[]) => {
    calls.push(`ports:${ports.map((entry) => entry.port)}`);
  },
  recordProxyState: async (_db: unknown, _id: string, value: Record<string, unknown>) => {
    recorded.push(value);
  },
  withAdvisoryLock: async (_db: unknown, key: string, run: () => Promise<unknown>) => {
    calls.push(`lock:${key}`);
    return { locked: true, value: await run() };
  },
}));
vi.mock("@enerthya/core/transport", () => ({
  connectServerRuntime: async () => {
    if (state.connectError) throw state.connectError;
    return {
      client: {
        listContainers: async () => [
          { Id: "c", Labels: { "enerthya.deployment": "d" }, Ports: [{ PublicPort: 32001 }] },
        ],
      },
    };
  },
  openHealthcheckTunnel: async (_target: unknown, port: number) => {
    calls.push(`tunnel:${port}`);
    return { url: "http://127.0.0.1:1", close: async () => calls.push("close") };
  },
}));
vi.mock("@enerthya/core/proxy-container", async (original) => ({
  ...(await original<typeof import("@enerthya/core/proxy-container")>()),
  ensureProxyContainer: async () => calls.push("ensure"),
  removeProxyContainer: async () => calls.push("remove"),
}));
vi.mock("@enerthya/core/proxy", async (original) => ({
  ...(await original<typeof import("@enerthya/core/proxy")>()),
  publishRoutes: async (_url: string, _routes: unknown, options: unknown) => {
    calls.push(`publish:${JSON.stringify(options)}`);
    if (state.publishError) throw state.publishError;
  },
}));
vi.mock("../src/server-runtime", () => ({ serverTransport: (server: unknown) => server }));

const { publishServerRoutes, updateRemoteProxies } = await import("../src/remote-proxies");

describe("the proxy of a remote server", () => {
  beforeEach(() => {
    calls.length = 0;
    recorded.length = 0;
    state.server = { id: "srv-1", name: "edge", host: "198.51.100.7", servesDomains: true };
    state.connectError = null;
    state.publishError = null;
    vi.stubGlobal("fetch", async () => new Response("null"));
    return () => vi.unstubAllGlobals();
  });

  it("stores the ports first, then publishes that server's own routes", async () => {
    await publishServerRoutes("srv-1");
    expect(calls).toEqual([
      "lock:proxy:routes:srv-1",
      "ensure",
      "ports:32001",
      "tunnel:2019",
      "routes:srv-1",
      'publish:{"origin":"http://127.0.0.1:2019","holdPorts":true}',
      "close",
    ]);
    expect(recorded).toEqual([{ proxySeenAt: expect.any(Date), proxyError: null }]);
  });

  it("removes the proxy when it was turned off, and forgets it only then", async () => {
    state.server = { ...state.server, servesDomains: false };
    await publishServerRoutes("srv-1");
    expect(calls).toEqual(["lock:proxy:routes:srv-1", "remove"]);
    expect(recorded).toEqual([{ proxyInstalled: false, proxySeenAt: null, proxyError: null }]);

    recorded.length = 0;
    state.connectError = new Error("connect ETIMEDOUT");
    await expect(publishServerRoutes("srv-1")).rejects.toThrow("ETIMEDOUT");
    expect(recorded).toEqual([{ proxyError: "connect ETIMEDOUT" }]);
  });

  it("keeps the reason a port is taken, and closes the tunnel", async () => {
    state.publishError = new Error(
      "listening on :80: listen tcp :80: bind: address already in use",
    );
    await expect(publishServerRoutes("srv-1")).rejects.toThrow("Port 80 is already in use");
    expect(calls.at(-1)).toBe("close");
    expect(recorded[0]?.proxyError).toContain("Port 80 is already in use");
  });

  it("does not let one server stop the pass", async () => {
    state.connectError = new Error("connect ETIMEDOUT");
    await expect(updateRemoteProxies()).resolves.toBeUndefined();
  });
});
