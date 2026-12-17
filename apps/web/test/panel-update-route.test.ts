import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.fn();
const owner = vi.fn();
const update = vi.fn();

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ getAuth: () => ({ api: { getSession: () => session() } }) }));
vi.mock("@enerthya/db", () => ({ getDb: () => ({}), isInstallOwner: () => owner() }));
vi.mock("@/lib/panel-update", () => ({ checkPanelUpdate: () => update() }));

const { GET } = await import("@/app/api/panel-update/route");

describe("GET /api/panel-update", () => {
  beforeEach(() => {
    session.mockReset().mockResolvedValue({ user: { id: "user_1" } });
    owner.mockReset().mockResolvedValue(true);
    update.mockReset().mockResolvedValue({ current: "1.14.0", latest: "1.15.0" });
  });

  it("belongs to the install owner behind a session", async () => {
    session.mockResolvedValueOnce(null);
    expect((await GET()).status).toBe(401);
    owner.mockResolvedValue(false);
    expect((await GET()).status).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });

  it("returns the update notice with no-store", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      update: { current: "1.14.0", latest: "1.15.0" },
    });
  });

  it("returns null when the panel is current", async () => {
    update.mockResolvedValue(null);
    expect(await (await GET()).json()).toEqual({ update: null });
  });
});
