import { checkQueueReady } from "@enerthya/core/queue-readiness";
import { checkDatabaseReady } from "@enerthya/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../app/api/ready/route";

vi.mock("@enerthya/core/queue-readiness", () => ({ checkQueueReady: vi.fn() }));
vi.mock("@enerthya/db", () => ({ checkDatabaseReady: vi.fn() }));

afterEach(() => vi.clearAllMocks());

describe("panel readiness", () => {
  it.each([
    [true, true, 200],
    [true, false, 503],
    [false, true, 503],
    [false, false, 503],
  ])("reports readiness with database %s and queue %s", async (database, queue, status) => {
    vi.mocked(checkDatabaseReady).mockResolvedValue(database);
    vi.mocked(checkQueueReady).mockResolvedValue(queue);

    const response = await GET();
    expect(response.status).toBe(status);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      status: status === 200 ? "ready" : "unavailable",
    });
  });

  it("shares an active probe and checks again when it finishes", async () => {
    const database = Promise.withResolvers<boolean>();
    vi.mocked(checkDatabaseReady).mockReturnValueOnce(database.promise);
    vi.mocked(checkQueueReady).mockResolvedValue(true);

    const first = GET();
    const second = GET();
    expect(checkDatabaseReady).toHaveBeenCalledTimes(1);
    expect(checkQueueReady).toHaveBeenCalledTimes(1);
    database.resolve(true);
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);

    vi.mocked(checkDatabaseReady).mockResolvedValue(false);
    expect((await GET()).status).toBe(503);
    expect(checkDatabaseReady).toHaveBeenCalledTimes(2);
  });
});
