import { describe, expect, it } from "vitest";
import { domainSchema } from "../lib/validation/domain";

describe("domainSchema", () => {
  it("accepts a normal hostname and normalises case", () => {
    const parsed = domainSchema.parse({ hostname: "APP.Example.com" });
    expect(parsed.hostname).toBe("app.example.com");
  });

  it("rejects a final label longer than 63 characters", () => {
    const hostname = `a.${"a".repeat(64)}`;
    expect(domainSchema.safeParse({ hostname }).success).toBe(false);
  });

  it("rejects a scheme, path or wildcard", () => {
    expect(domainSchema.safeParse({ hostname: "https://app.example.com" }).success).toBe(false);
    expect(domainSchema.safeParse({ hostname: "app.example.com/path" }).success).toBe(false);
    expect(domainSchema.safeParse({ hostname: "*.example.com" }).success).toBe(false);
  });
});
