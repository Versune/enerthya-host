import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cursor: null as string | null,
  inserted: [] as { applicationId: string; containerId: string; at: Date; message: string }[],
  savedCursor: null as string | null,
  options: null as Record<string, unknown> | null,
}));

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectServingContainers: async () => [
    { applicationId: "app_1", applicationName: "Shop", containerId: "c_1" },
  ],
  selectRuntimeLogCursor: async () => mocks.cursor,
  insertRuntimeLogLines: async (_db: unknown, rows: typeof mocks.inserted) => {
    mocks.inserted.push(...rows);
  },
  setRuntimeLogCursor: async (_db: unknown, _containerId: string, value: string) => {
    mocks.savedCursor = value;
  },
}));
vi.mock("../src/log", () => ({
  logger: { debug: vi.fn(), warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../src/server-runtime", () => ({
  connectContainerHost: async () => ({
    client: {
      getContainer: () => ({
        logs: async (options: Record<string, unknown>) => {
          mocks.options = options;
          return Buffer.from(
            "2026-12-17T03:00:01.000000001Z ready\n2026-12-17T03:00:02.000000002Z handling request\n",
          );
        },
      }),
    },
  }),
}));

const { collectRuntimeLogs } = await import("../src/runtime-log-collector");

describe("collectRuntimeLogs", () => {
  beforeEach(() => {
    mocks.cursor = null;
    mocks.inserted = [];
    mocks.savedCursor = null;
    mocks.options = null;
  });

  it("tails the recent lines on first sight and stores them", async () => {
    await expect(collectRuntimeLogs()).resolves.toBe(2);
    expect(mocks.options).toMatchObject({ tail: 200, timestamps: true });
    expect(mocks.inserted.map((row) => row.message)).toEqual(["ready", "handling request"]);
    expect(mocks.savedCursor).toBe("2026-12-17T03:00:02.000000002Z");
  });

  it("uses the stored cursor and skips lines already seen", async () => {
    mocks.cursor = "2026-12-17T03:00:01.000000001Z";
    await expect(collectRuntimeLogs()).resolves.toBe(1);
    expect(mocks.options).not.toHaveProperty("tail");
    expect(mocks.options?.since).toBeGreaterThan(0);
    expect(mocks.inserted.map((row) => row.message)).toEqual(["handling request"]);
  });
});
