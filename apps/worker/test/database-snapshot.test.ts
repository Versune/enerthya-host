import { beforeEach, describe, expect, it, vi } from "vitest";

const ask = vi.fn();
const close = vi.fn();
const open = vi.fn();

vi.mock("@enerthya/core/runtime", () => ({
  openExecSession: (_client: unknown, id: string, command: string[]) => {
    open(id, command);
    return Promise.resolve({ ask, close });
  },
}));

const { withDatabaseSnapshot } = await import("../src/database-snapshot");
const target = { user: "app", database: "shop" };

describe("withDatabaseSnapshot", () => {
  beforeEach(() => {
    ask.mockReset();
    close.mockReset();
    open.mockReset();
  });

  it("counts inside the transaction whose snapshot the dump will use", async () => {
    ask.mockResolvedValue("00000004-0000002A-1\norders\t18234\nempty\t0\n");
    const seen = await withDatabaseSnapshot({} as never, "c1", target, async (snapshot) => {
      // The transaction has to outlive the dump.
      expect(close).not.toHaveBeenCalled();
      return snapshot;
    });
    expect(seen).toEqual({
      id: "00000004-0000002A-1",
      rows: [
        { table: "orders", rows: 18234 },
        { table: "empty", rows: 0 },
      ],
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]?.[1]).toEqual(expect.arrayContaining(["-U", "app", "-d", "shop"]));

    const script = ask.mock.calls[0]?.[0] as string;
    const order = ["repeatable read read only", "pg_export_snapshot()", "count(*)"].map((part) =>
      script.indexOf(part),
    );
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("ends the transaction when the dump fails, or when there is no snapshot", async () => {
    ask.mockResolvedValue("00000004-0000002A-1\n");
    await expect(
      withDatabaseSnapshot({} as never, "c1", target, async () => {
        throw new Error("pg_dump failed");
      }),
    ).rejects.toThrow("pg_dump failed");

    ask.mockResolvedValue("not a snapshot\n");
    const work = vi.fn();
    await expect(withDatabaseSnapshot({} as never, "c1", target, work)).rejects.toThrow(
      /did not export a snapshot/,
    );
    expect(work).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(2);
  });
});
