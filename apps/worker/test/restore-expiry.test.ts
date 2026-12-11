import { beforeEach, describe, expect, it, vi } from "vitest";

const expired = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  selectExpiredRestores: (...args: unknown[]) => expired(...args),
}));

const { expireRestores, RESTORE_TTL_HOURS } = await import("../src/backup");

describe("expireRestores", () => {
  beforeEach(() => {
    expired.mockReset().mockResolvedValue([{ id: "b1" }, { id: "b2" }]);
  });

  it("asks for the restores older than the TTL", async () => {
    const now = new Date("2026-12-11T12:00:00Z");

    await expect(expireRestores(now, {} as never)).resolves.toEqual(["b1", "b2"]);

    const cutoff = new Date(now.getTime() - RESTORE_TTL_HOURS * 3_600_000);
    expect(expired).toHaveBeenCalledExactlyOnceWith({}, cutoff);
  });

  it("returns nothing when every restore is still inside the window", async () => {
    expired.mockResolvedValue([]);
    await expect(expireRestores(new Date("2026-12-11T12:00:00Z"), {} as never)).resolves.toEqual(
      [],
    );
  });
});
