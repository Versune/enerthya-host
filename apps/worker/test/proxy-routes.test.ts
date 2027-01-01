import { caddyConfig } from "@enerthya/core/proxy";
import type { Database } from "@enerthya/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const log = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("../src/log", () => ({ logger: log }));
vi.mock("@enerthya/db", () => ({
  selectDomainRoutes: async () => [
    { hostname: "panel.example.com", port: 8420 },
    { hostname: "shop.example.com", port: 8080 },
  ],
}));

import { localProxyRoutes } from "../src/proxy-routes";

const db = {} as Database;
const panel = [
  { hostname: "panel.example.com", port: 8420 },
  { hostname: "shop.example.com", port: 8080 },
];

beforeEach(() => log.warn.mockClear());
afterEach(() => vi.unstubAllEnvs());

describe("localProxyRoutes", () => {
  it("serves only the panel's domains when the variable is unset", async () => {
    vi.stubEnv("PROXY_STATIC_ROUTES", "");
    expect(await localProxyRoutes(db)).toEqual(panel);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("adds the operator's routes", async () => {
    vi.stubEnv("PROXY_STATIC_ROUTES", '[{"hostname":"site.example.com","port":3000}]');
    expect(await localProxyRoutes(db)).toEqual([
      ...panel,
      { hostname: "site.example.com", port: 3000 },
    ]);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it.each(["not json", "{}", '[{"hostname":"*.example.com","port":3000}]'])(
    "still publishes the panel's domains when the variable is %s",
    async (value) => {
      vi.stubEnv("PROXY_STATIC_ROUTES", value);
      expect(await localProxyRoutes(db)).toEqual(panel);
      expect(log.warn).toHaveBeenCalledOnce();
    },
  );

  it("gives a hostname in both lists to the operator, so the publish is accepted", async () => {
    vi.stubEnv("PROXY_STATIC_ROUTES", '[{"hostname":"shop.example.com","port":3000}]');
    const routes = await localProxyRoutes(db);
    expect(routes).toEqual([panel[0], { hostname: "shop.example.com", port: 3000 }]);
    expect(() => caddyConfig(routes)).not.toThrow();
    expect(log.warn).toHaveBeenCalledOnce();
  });
});
