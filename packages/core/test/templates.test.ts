import { describe, expect, it } from "vitest";
import { findServiceTemplate, SERVICE_TEMPLATES } from "../src/templates";

describe("the service-template catalog", () => {
  it("keeps every id unique", () => {
    const ids = SERVICE_TEMPLATES.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("pins an explicit image tag and never relies on latest", () => {
    for (const template of SERVICE_TEMPLATES) {
      const tagAt = template.image.lastIndexOf(":");
      const pathAt = template.image.lastIndexOf("/");
      // A registry port also uses a colon; only a colon after the last path
      // segment is the tag.
      expect(tagAt).toBeGreaterThan(pathAt);
      expect(template.image.slice(tagAt + 1)).not.toBe("");
      expect(template.image).not.toContain(" ");
      expect(template.image.endsWith(":latest")).toBe(false);
    }
  });

  it("declares a valid port and health-check path", () => {
    for (const template of SERVICE_TEMPLATES) {
      expect(Number.isInteger(template.port)).toBe(true);
      expect(template.port).toBeGreaterThan(0);
      expect(template.port).toBeLessThanOrEqual(65535);
      expect(template.healthcheckPath.startsWith("/")).toBe(true);
      expect(template.docsUrl.startsWith("https://")).toBe(true);
    }
  });

  it("uses unique variable keys within a template", () => {
    for (const template of SERVICE_TEMPLATES) {
      const keys = template.variables.map((variable) => variable.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("finds a template by id and refuses an unknown one", () => {
    expect(findServiceTemplate("nginx")?.image).toBe("nginx:1.27-alpine");
    expect(findServiceTemplate("not-a-template")).toBeNull();
  });
});
