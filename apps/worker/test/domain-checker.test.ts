import { beforeEach, describe, expect, it, vi } from "vitest";

const due = vi.fn();
const routes = vi.fn();
const update = vi.fn();
const observe = vi.fn();
const failed = vi.fn();
const recovered = vi.fn();

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectDomainsToCheck: () => due(),
  selectServedDomains: () => routes(),
  updateDomainCheck: (_db: unknown, id: string, result: unknown) => update(id, result),
}));
vi.mock("../src/notify", () => ({
  notifyDomainFailure: async (domain: { id: string }, detail: string) => failed(domain.id, detail),
  notifyDomainRecovery: async (id: string) => recovered(id),
}));
vi.mock("@enerthya/core/runtime", () => ({ connectRuntime: async () => null }));
vi.mock("@enerthya/core/domain-check", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/domain-check")>()),
  observeDomain: (...args: unknown[]) => observe(...args),
}));
const openPorts = vi.fn();
vi.mock("../src/remote-proxies", () => ({
  openProxyPorts: (id: string) => openPorts(id),
  remoteProxyLog: async () => "",
}));

const { checkDomains } = await import("../src/domain-checker");

const certificate = { trusted: true, validFrom: new Date(1), validTo: new Date(2) };
const works = { addresses: [{ address: "203.0.113.5", reach: "here" }], certificate };
const broken = { addresses: [], certificate: null };
const NOW = new Date("2026-12-13T12:00:00Z");
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1_000);
const domain = (status: string, failingSince: Date | null = null) => ({
  id: "dom-1",
  hostname: "shop.example.com",
  status,
  failingSince,
});

describe("checkDomains", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    failed.mockReset();
    recovered.mockReset();
    due.mockReset();
    routes.mockReset().mockResolvedValue([{ hostname: "shop.example.com", port: 1, server: null }]);
    update.mockReset().mockResolvedValue(undefined);
    observe.mockReset();
    return () => vi.useRealTimers();
  });

  it("records a domain that works, with its certificate", async () => {
    due.mockResolvedValue([domain("pending")]);
    observe.mockResolvedValue(works);
    await checkDomains();
    expect(update).toHaveBeenCalledWith("dom-1", {
      status: "active",
      detail: null,
      issuedAt: certificate.validFrom,
      expiresAt: certificate.validTo,
      failingSince: null,
    });
    expect(recovered).not.toHaveBeenCalled();
  });

  it("notes when a working domain stopped, and waits before telling anyone", async () => {
    due.mockResolvedValue([domain("active")]);
    observe.mockResolvedValue(broken);
    const run = checkDomains();
    await vi.runAllTimersAsync();
    await run;
    expect(update.mock.calls[0]?.[1]).toMatchObject({ failingSince: expect.any(Date) });
    expect(failed).not.toHaveBeenCalled();
  });

  it("reports a domain that stayed down", async () => {
    observe.mockResolvedValue(broken);
    due.mockResolvedValue([domain("failed", ago(90))]);
    await checkDomains();
    expect(failed).not.toHaveBeenCalled();

    due.mockResolvedValue([domain("failed", ago(150))]);
    await checkDomains();
    expect(failed).toHaveBeenCalledExactlyOnceWith("dom-1", expect.any(String));
    expect(update.mock.calls[1]?.[1]).toMatchObject({ failingSince: ago(150) });
  });

  it("never reports a domain that has not worked yet", async () => {
    due.mockResolvedValue([domain("pending")]);
    observe.mockResolvedValue(broken);
    await checkDomains();
    expect(update.mock.calls[0]?.[1]).toMatchObject({ failingSince: null });
    expect(failed).not.toHaveBeenCalled();
  });

  it("forgets the failure when the domain works again", async () => {
    due.mockResolvedValue([domain("failed", ago(900))]);
    observe.mockResolvedValue(works);
    await checkDomains();
    expect(update.mock.calls[0]?.[1]).toMatchObject({ status: "active", failingSince: null });
    expect(recovered).toHaveBeenCalledExactlyOnceWith("dom-1");
  });

  it("looks twice before saying that a working domain stopped working", async () => {
    due.mockResolvedValue([domain("active")]);
    observe.mockResolvedValueOnce(broken).mockResolvedValueOnce(works);
    const run = checkDomains();
    await vi.runAllTimersAsync();
    await run;
    expect(observe).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[0]?.[1]).toMatchObject({ status: "active" });
  });

  it("does not ask the network about a domain with nothing deployed", async () => {
    due.mockResolvedValue([domain("pending")]);
    routes.mockResolvedValue([]);
    await checkDomains();
    expect(observe).not.toHaveBeenCalled();
    expect(update.mock.calls[0]?.[1]).toMatchObject({
      status: "pending",
      detail: expect.stringMatching(/Nothing is deployed/),
    });
  });

  it("writes nothing when the check proves nothing", async () => {
    due.mockResolvedValue([domain("pending"), { ...domain("pending"), id: "dom-2" }]);
    observe.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("the resolver is down"));
    await checkDomains();
    expect(update).not.toHaveBeenCalled();
  });

  describe("a domain of another server", () => {
    const edge = { id: "srv-1", name: "edge", host: "198.51.100.7", servesDomains: true };
    const served = (server: unknown) => [{ hostname: "shop.example.com", port: 1, server }];

    it("is compared with that server's proxy, through the tunnel", async () => {
      const close = vi.fn().mockResolvedValue(undefined);
      openPorts.mockReset().mockResolvedValue({ http: 40_080, https: 40_443, close });
      routes.mockResolvedValue(served(edge));
      due.mockResolvedValue([domain("pending")]);
      observe.mockResolvedValue(works);
      await checkDomains();
      expect(openPorts).toHaveBeenCalledWith("srv-1");
      expect(observe).toHaveBeenCalledWith("shop.example.com", {
        proxyHttpPort: 40_080,
        proxyHttpsPort: 40_443,
      });
      expect(close).toHaveBeenCalledTimes(1);
      expect(update.mock.calls[0]?.[1]).toMatchObject({ status: "active" });
    });

    it("names that server when the DNS is missing", async () => {
      openPorts.mockReset().mockResolvedValue({ http: 1, https: 2, close: async () => undefined });
      routes.mockResolvedValue(served(edge));
      due.mockResolvedValue([domain("pending")]);
      observe.mockResolvedValue(broken);
      await checkDomains();
      expect(update.mock.calls[0]?.[1].detail).toContain("the address of edge (198.51.100.7)");
    });

    it("says what to turn on when that server does not serve domains", async () => {
      openPorts.mockReset();
      routes.mockResolvedValue(served({ ...edge, servesDomains: false }));
      due.mockResolvedValue([domain("pending")]);
      await checkDomains();
      expect(openPorts).not.toHaveBeenCalled();
      expect(update.mock.calls[0]?.[1]).toMatchObject({
        status: "failed",
        detail: "edge does not serve domains. Turn that on for it on the Servers page.",
      });
    });
  });
});
