import { beforeEach, describe, expect, it, vi } from "vitest";

const due = vi.fn();
const routes = vi.fn();
const update = vi.fn();
const observe = vi.fn();

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectDomainsToCheck: () => due(),
  selectDomainRoutes: () => routes(),
  updateDomainCheck: (_db: unknown, id: string, result: unknown) => update(id, result),
}));
vi.mock("@enerthya/core/runtime", () => ({ connectRuntime: async () => null }));
vi.mock("@enerthya/core/domain-check", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/domain-check")>()),
  observeDomain: (hostname: string) => observe(hostname),
}));

const { checkDomains } = await import("../src/domain-checker");

const certificate = { trusted: true, validFrom: new Date(1), validTo: new Date(2) };
const works = { addresses: [{ address: "203.0.113.5", reach: "here" }], certificate };
const broken = { addresses: [], certificate: null };
const domain = (status: string) => ({ id: "dom-1", hostname: "shop.example.com", status });

describe("checkDomains", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    due.mockReset();
    routes.mockReset().mockResolvedValue([{ hostname: "shop.example.com", port: 1 }]);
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
    });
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
});
