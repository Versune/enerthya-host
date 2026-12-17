import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sample: { diskPercent: 0, diskUsed: 0, diskTotal: 0 },
  high: vi.fn(async () => undefined),
  recovery: vi.fn(async () => undefined),
}));

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectReadyRemoteServers: async () => [],
}));
vi.mock("../src/host-stats-server", () => ({
  collectHostStats: async () => mocks.sample,
}));
vi.mock("../src/log", () => ({
  logger: { debug: vi.fn(), warn: vi.fn() },
}));
vi.mock("../src/notify", () => ({
  notifyDiskHigh: mocks.high,
  notifyDiskRecovery: mocks.recovery,
}));

const { diskVerdict, watchDisks } = await import("../src/disk-watch");

describe("disk watch", () => {
  beforeEach(() => {
    mocks.high.mockClear();
    mocks.recovery.mockClear();
  });

  it("uses hysteresis around the alert threshold", () => {
    expect(diskVerdict(95)).toBe(true);
    expect(diskVerdict(90)).toBe(true);
    expect(diskVerdict(88)).toBeNull();
    expect(diskVerdict(85)).toBe(false);
    expect(diskVerdict(0)).toBeNull();
    expect(diskVerdict(Number.NaN)).toBeNull();
  });

  it("reports a full disk once and the recovery when space returns", async () => {
    mocks.sample = { diskPercent: 95, diskUsed: 95 * 1024 ** 3, diskTotal: 100 * 1024 ** 3 };
    await watchDisks();
    expect(mocks.high).toHaveBeenCalledWith(
      { serverId: undefined, name: "this server" },
      expect.stringContaining("95%"),
    );
    await watchDisks();
    expect(mocks.high).toHaveBeenCalledTimes(1);
    mocks.sample = { diskPercent: 80, diskUsed: 80 * 1024 ** 3, diskTotal: 100 * 1024 ** 3 };
    await watchDisks();
    expect(mocks.recovery).toHaveBeenCalledWith("host");
  });
});
