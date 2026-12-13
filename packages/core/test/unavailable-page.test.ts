import { describe, expect, it } from "vitest";
import { dotMatrix } from "../src/dot-matrix";
import { caddyConfig } from "../src/proxy";
import { unavailablePage } from "../src/unavailable-page";

describe("dotMatrix", () => {
  it("draws every dot of every digit once, on or off", () => {
    const { width, height, lit, unlit } = dotMatrix("0123456789");
    const dots = [...(lit + unlit).matchAll(/M\d+ \d+h0/g)].map(([dot]) => dot);
    expect(dots).toHaveLength(10 * 5 * 7);
    expect(new Set(dots).size).toBe(dots.length);
    expect([width, height]).toEqual([68, 7]);
  });

  it("refuses what the display cannot show", () => {
    expect(() => dotMatrix("4o4")).toThrow(/"o"/);
  });
});

describe("the page of an application that does not answer", () => {
  const { servers } = caddyConfig([{ hostname: "app.example.com", port: 1 }]).apps.http;
  const routes = servers.enerthya?.errors?.routes ?? [];

  it("answers each error of the proxy with that same status, never with a 200", () => {
    expect(routes).toHaveLength(6);
    for (const { match, handle } of routes) {
      const status = match[0]?.vars["{http.error.status_code}"]?.[0];
      expect(handle[0]?.status_code).toBe(Number(status));
      expect(handle[0]?.body).toContain(`aria-label="${status}"`);
      expect(handle[0]?.headers["Cache-Control"]).toEqual(["no-store"]);
    }
  });

  it("is only for a client that asked for a page, in Portuguese before the fallback", () => {
    expect(routes.every(({ match }) => match[0]?.header.Accept?.[0] === "*text/html*")).toBe(true);
    expect(routes.map(({ match }) => match[0]?.header["Accept-Language"]?.[0] ?? "any")).toEqual([
      ...["pt*", "any", "pt*", "any", "pt*", "any"],
    ]);
  });

  it("loads nothing from anywhere and names neither the panel nor a host", () => {
    const page = unavailablePage(502, "en");
    expect(page).not.toMatch(/https?:|src=|@import|url\(/);
    expect(page).not.toMatch(/enerthya/i);
    // Caddy replaces its own placeholders inside the body.
    expect(page).not.toMatch(/\{(http|env|system)\./);
  });
});
