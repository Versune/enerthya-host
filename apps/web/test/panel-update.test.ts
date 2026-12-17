import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkPanelUpdate,
  fetchLatestVersion,
  isNewerVersion,
  normalizeVersion,
  resetPanelUpdateCache,
  VERSIONS_URL,
} from "@/lib/panel-update";

const versions = (version: string) =>
  JSON.stringify({ "enerthya-host": { version, published: "2026-12-17T00:00:00Z" } });

beforeEach(() => resetPanelUpdateCache());

describe("normalizeVersion", () => {
  it("accepts release tags with or without a v prefix", () => {
    expect(normalizeVersion("v1.14.0")).toBe("1.14.0");
    expect(normalizeVersion(" 1.15.2 ")).toBe("1.15.2");
  });

  it.each([undefined, null, "", "latest", "1.14", "1.14.0-rc.1", "v1.x.0"])(
    "refuses %j",
    (value) => {
      expect(normalizeVersion(value)).toBeNull();
    },
  );
});

describe("isNewerVersion", () => {
  it("compares major, minor and patch numerically", () => {
    expect(isNewerVersion("1.15.0", "1.14.0")).toBe(true);
    expect(isNewerVersion("1.14.1", "1.14.0")).toBe(true);
    expect(isNewerVersion("2.0.0", "1.99.99")).toBe(true);
    expect(isNewerVersion("1.9.0", "1.10.0")).toBe(false);
    expect(isNewerVersion("1.14.0", "1.14.0")).toBe(false);
    expect(isNewerVersion("1.13.9", "1.14.0")).toBe(false);
  });

  it("does not treat an invalid version as newer", () => {
    expect(isNewerVersion("latest", "1.14.0")).toBe(false);
    expect(isNewerVersion("1.15.0", "dev")).toBe(false);
  });
});

describe("fetchLatestVersion", () => {
  it("reads the panel version from the release manifest", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).toBe(VERSIONS_URL);
      return new Response(versions("1.15.0"), { status: 200 });
    }) as unknown as typeof fetch;
    await expect(fetchLatestVersion(fetchImpl)).resolves.toBe("1.15.0");
  });

  it.each([
    ["not ok", () => new Response(versions("1.15.0"), { status: 503 })],
    [
      "not JSON",
      () =>
        new Response("<html>nope</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    ],
    ["missing entry", () => new Response(JSON.stringify({}), { status: 200 })],
    ["invalid version", () => new Response(versions("latest"), { status: 200 })],
    ["too large", () => new Response(" ".repeat(9_000) + versions("1.15.0"), { status: 200 })],
  ])("returns null for %s", async (_label, response) => {
    const fetchImpl = vi.fn(async () => response()) as unknown as typeof fetch;
    await expect(fetchLatestVersion(fetchImpl)).resolves.toBeNull();
  });

  it("returns null when the CDN cannot be reached", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    await expect(fetchLatestVersion(fetchImpl)).resolves.toBeNull();
  });
});

describe("checkPanelUpdate", () => {
  it("reports a notice only when the latest release is newer", async () => {
    const fetchImpl = vi.fn(async () => new Response(versions("1.15.0"), { status: 200 }));
    await expect(
      checkPanelUpdate({ current: "v1.14.0", fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).resolves.toEqual({ current: "1.14.0", latest: "1.15.0" });
    resetPanelUpdateCache();
    await expect(
      checkPanelUpdate({ current: "1.15.0", fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).resolves.toBeNull();
  });

  it("does not check when the running version is unknown", async () => {
    const fetchImpl = vi.fn(async () => new Response(versions("1.15.0"), { status: 200 }));
    await expect(
      checkPanelUpdate({ current: "", fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("caches a successful answer for six hours and a failure for ten minutes", async () => {
    const success = vi
      .fn()
      .mockResolvedValueOnce(new Response(versions("1.15.0"), { status: 200 }))
      .mockResolvedValueOnce(new Response(versions("1.16.0"), { status: 200 }));
    const fetchImpl = success as unknown as typeof fetch;
    const start = 1_000_000;
    await expect(checkPanelUpdate({ current: "1.14.0", fetchImpl, now: start })).resolves.toEqual({
      current: "1.14.0",
      latest: "1.15.0",
    });
    await checkPanelUpdate({ current: "1.14.0", fetchImpl, now: start + 60_000 });
    expect(success).toHaveBeenCalledTimes(1);
    await expect(
      checkPanelUpdate({ current: "1.14.0", fetchImpl, now: start + 6 * 60 * 60 * 1000 }),
    ).resolves.toEqual({ current: "1.14.0", latest: "1.16.0" });

    resetPanelUpdateCache();
    const offline = vi.fn(async () => {
      throw new Error("offline");
    });
    const failing = offline as unknown as typeof fetch;
    await expect(
      checkPanelUpdate({ current: "1.14.0", fetchImpl: failing, now: start }),
    ).resolves.toBeNull();
    await checkPanelUpdate({ current: "1.14.0", fetchImpl: failing, now: start + 60_000 });
    expect(offline).toHaveBeenCalledTimes(1);
    await checkPanelUpdate({ current: "1.14.0", fetchImpl: failing, now: start + 10 * 60 * 1000 });
    expect(offline).toHaveBeenCalledTimes(2);
  });
});
