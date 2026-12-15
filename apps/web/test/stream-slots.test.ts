import { beforeEach, describe, expect, it, vi } from "vitest";

const ready = vi.fn();
const closed = vi.fn();

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  applicationInOrganization: async () => true,
  // Only `srv-own` belongs to org-1.
  findServer: async (_db: unknown, organizationId: string, id: string) =>
    organizationId === "org-1" && id === "srv-own" ? { id } : null,
  notifyChannel: async () => undefined,
  listenToChannel: () => ({ ready: ready(), close: async () => closed() }),
}));
vi.mock("@/lib/current-org", () => ({
  currentOrganization: async () => ({ organization: { id: "org-1" } }),
}));
vi.mock("@/lib/require-admin", () => ({
  requireAdmin: async () => ({ ok: true, context: { organization: { id: "org-1" } } }),
}));

const { activeListenerSlots, MAX_CONCURRENT_LISTENERS } = await import("@/lib/listener-cap");
const host = await import("../app/api/host/stats/route");
const terminal = await import("../app/api/applications/[id]/terminal/stream/route");

const openTerminal = (signal?: AbortSignal) =>
  terminal.GET(new Request("http://panel.test/stream?session=s1", { signal }), {
    params: Promise.resolve({ id: "app-1" }),
  });

describe("a stream gives its slot back", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgres://panel");
    ready.mockReset().mockResolvedValue(undefined);
    closed.mockReset();
    return () => vi.unstubAllEnvs();
  });

  it("when the worker never answers about the host", async () => {
    vi.useFakeTimers();
    try {
      for (let asked = 0; asked <= MAX_CONCURRENT_LISTENERS; asked += 1) {
        const answer = host.GET(new Request("http://panel/api/host/stats"));
        await vi.advanceTimersByTimeAsync(10_000);
        expect((await answer).status).toBe(504);
      }
      expect(activeListenerSlots()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("when the terminal's tab closes, before or after the connection is ready", async () => {
    const tab = new AbortController();
    expect((await openTerminal(tab.signal)).status).toBe(200);
    expect(activeListenerSlots()).toBe(1);
    tab.abort();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
    expect(activeListenerSlots()).toBe(0);

    let connect = () => {};
    ready.mockReturnValue(new Promise<void>((resolve) => (connect = resolve)));
    const early = new AbortController();
    await openTerminal(early.signal);
    early.abort();
    connect();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(2));
    expect(activeListenerSlots()).toBe(0);
  });

  it("when the terminal cannot reach the database", async () => {
    ready.mockReturnValue(Promise.reject(new Error("too many connections")));
    await openTerminal();
    await vi.waitFor(() => expect(activeListenerSlots()).toBe(0));
    expect(closed).toHaveBeenCalledOnce();
  });

  it("when the server named is not this organization's", async () => {
    const answer = await host.GET(new Request("http://panel/api/host/stats?server=srv-other"));
    expect(answer.status).toBe(404);
    expect(activeListenerSlots()).toBe(0);
  });
});
