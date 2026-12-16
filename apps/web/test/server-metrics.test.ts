import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const currentOrganization = vi.fn();
const findServer = vi.fn();
const selectServerMetrics = vi.fn();

vi.mock("@/lib/current-org", () => ({
  currentOrganization: () => currentOrganization(),
}));

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  findServer: (...args: unknown[]) => findServer(...args),
  selectServerMetrics: (...args: unknown[]) => selectServerMetrics(...args),
}));

const { GET } = await import("@/app/api/servers/[id]/metrics/route");

const orgContext = {
  session: { user: { id: "user_1" }, session: { activeOrganizationId: "org_1" } },
  organization: { id: "org_1", name: "Acme", slug: "acme" },
  role: "member" as const,
};

const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("GET /api/servers/[id]/metrics", () => {
  beforeEach(() => {
    currentOrganization.mockReset();
    findServer.mockReset();
    selectServerMetrics.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 401 when not signed in", async () => {
    currentOrganization.mockResolvedValue(null);

    const response = await GET(
      new Request("http://panel.test/api/servers/srv_1/metrics"),
      params("srv_1"),
    );

    expect(response.status).toBe(401);
    expect(findServer).not.toHaveBeenCalled();
    expect(selectServerMetrics).not.toHaveBeenCalled();
  });

  it("returns 404 for a server of another organization without querying metrics", async () => {
    currentOrganization.mockResolvedValue(orgContext);
    findServer.mockResolvedValue(null);

    const response = await GET(
      new Request("http://panel.test/api/servers/srv_other/metrics"),
      params("srv_other"),
    );

    expect(response.status).toBe(404);
    expect(findServer).toHaveBeenCalledExactlyOnceWith({}, "org_1", "srv_other");
    expect(selectServerMetrics).not.toHaveBeenCalled();
  });

  it("returns 200 with points for a server of the caller's organization", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T12:00:30Z"));

    const sampleAt = Date.parse("2026-12-16T12:00:00Z") / 1000;
    const step = {
      at: sampleAt,
      cpu: 12.5,
      cpuPeak: 25,
      memory: 512,
      memoryPeak: 640,
      memoryLimit: 2048,
    };

    currentOrganization.mockResolvedValue(orgContext);
    findServer.mockResolvedValue({ id: "srv_1", name: "edge-1" });
    selectServerMetrics.mockResolvedValue([step]);

    const response = await GET(
      new Request("http://panel.test/api/servers/srv_1/metrics"),
      params("srv_1"),
    );

    expect(response.status).toBe(200);
    expect(findServer).toHaveBeenCalledExactlyOnceWith({}, "org_1", "srv_1");
    expect(selectServerMetrics).toHaveBeenCalledExactlyOnceWith({}, "srv_1", {
      since: new Date("2026-12-16T11:01:00Z"),
      stepSeconds: 60,
    });
    const body = (await response.json()) as { points: Array<Record<string, unknown>> };
    expect(body.points).toHaveLength(60);
    expect(body.points.at(-1)).toEqual(step);
  });

  it("returns 400 for an unknown range query parameter", async () => {
    currentOrganization.mockResolvedValue(orgContext);
    findServer.mockResolvedValue({ id: "srv_1", name: "edge-1" });

    const response = await GET(
      new Request("http://panel.test/api/servers/srv_1/metrics?range=30d"),
      params("srv_1"),
    );

    expect(response.status).toBe(400);
    expect(selectServerMetrics).not.toHaveBeenCalled();
  });
});
