import { describe, expect, it } from "vitest";
import { parseStaticRoutes } from "../src/proxy";

const site = { hostname: "enerthya.website", port: 3000 };

describe("parseStaticRoutes", () => {
  it("reads nothing when the variable is unset or blank", () => {
    expect(parseStaticRoutes(undefined)).toEqual({ routes: [], problems: [] });
    expect(parseStaticRoutes("   ")).toEqual({ routes: [], problems: [] });
  });

  it("reads a list of hostname and port routes", () => {
    const routes = [site, { hostname: "www.enerthya.website", port: 3000 }];
    expect(parseStaticRoutes(JSON.stringify(routes))).toEqual({ routes, problems: [] });
  });

  it("reports text that is not JSON", () => {
    expect(parseStaticRoutes("enerthya.website:3000")).toEqual({
      routes: [],
      problems: [expect.stringMatching(/not valid JSON/)],
    });
  });

  it("reports a value that is not a list", () => {
    expect(parseStaticRoutes(JSON.stringify(site))).toEqual({
      routes: [],
      problems: [expect.stringMatching(/JSON list/)],
    });
  });

  it.each([
    ["no port", { hostname: "a.example.com" }, /needs a "hostname" and a "port"/],
    ["null", null, /needs a "hostname" and a "port"/],
    ["a wildcard", { hostname: "*.example.com", port: 3000 }, /not a hostname/],
    ["a port out of range", { hostname: "a.example.com", port: 70000 }, /not a port/],
    ["a repeated hostname", { ...site, port: 4000 }, /more than once/],
  ])("leaves out an entry with %s and keeps the others", (_name, entry, problem) => {
    const last = { hostname: "last.example.com", port: 5000 };
    expect(parseStaticRoutes(JSON.stringify([site, entry, last]))).toEqual({
      routes: [site, last],
      problems: [expect.stringMatching(problem)],
    });
  });
});
