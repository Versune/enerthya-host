import { describe, expect, it } from "vitest";
import { parseStaticRoutes } from "../src/proxy";

describe("parseStaticRoutes", () => {
  it("reads nothing when the variable is unset or blank", () => {
    expect(parseStaticRoutes(undefined)).toEqual([]);
    expect(parseStaticRoutes("   ")).toEqual([]);
  });

  it("reads a list of hostname and port routes", () => {
    expect(
      parseStaticRoutes(
        '[{"hostname":"enerthya.website","port":3000},{"hostname":"www.enerthya.website","port":3000}]',
      ),
    ).toEqual([
      { hostname: "enerthya.website", port: 3000 },
      { hostname: "www.enerthya.website", port: 3000 },
    ]);
  });

  it("refuses text that is not JSON", () => {
    expect(() => parseStaticRoutes("enerthya.website:3000")).toThrow(/not valid JSON/);
  });

  it("refuses a value that is not a list", () => {
    expect(() => parseStaticRoutes('{"hostname":"enerthya.website","port":3000}')).toThrow(
      /JSON list/,
    );
  });

  it("refuses an entry without a hostname or a port", () => {
    expect(() => parseStaticRoutes('[{"hostname":"enerthya.website"}]')).toThrow(
      /needs a "hostname" and a "port"/,
    );
  });

  it("refuses a hostname Caddy cannot match", () => {
    expect(() => parseStaticRoutes('[{"hostname":"*.enerthya.website","port":3000}]')).toThrow(
      /not a hostname/,
    );
  });
});
