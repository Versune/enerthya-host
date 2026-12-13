import type { ServiceTemplate } from "@enerthya/core/templates";
import { describe, expect, it } from "vitest";
import { resolveTemplateVariables, templateApplicationSchema } from "@/lib/validation/template";

const template: ServiceTemplate = {
  id: "example",
  name: "Example",
  summary: "A test template",
  description: "Used to exercise the variable rules.",
  image: "example/app:1.0.0",
  port: 8080,
  healthcheckPath: "/health",
  dataPaths: [],
  docsUrl: "https://example.com/docs",
  variables: [
    { key: "REQUIRED_KEY", label: "Required key", required: true },
    { key: "DEFAULTED_KEY", label: "Defaulted key", required: false, defaultValue: "fallback" },
    { key: "OPTIONAL_KEY", label: "Optional key", required: false, secret: true },
  ],
};

describe("templateApplicationSchema", () => {
  it("accepts an empty name so the API can use the template name", () => {
    const parsed = templateApplicationSchema.safeParse({
      environmentId: "env_1",
      variables: {},
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.name).toBe("");
  });

  it("refuses a one-character name", () => {
    const parsed = templateApplicationSchema.safeParse({
      name: "x",
      environmentId: "env_1",
      variables: {},
    });
    expect(parsed.success).toBe(false);
  });

  it("defaults variables to an empty record", () => {
    const parsed = templateApplicationSchema.safeParse({ environmentId: "env_1" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.variables).toEqual({});
  });
});

describe("resolveTemplateVariables", () => {
  it("stores supplied values verbatim", () => {
    const result = resolveTemplateVariables(template, {
      REQUIRED_KEY: " value with spaces ",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.values).toEqual([
        { key: "REQUIRED_KEY", value: " value with spaces " },
        { key: "DEFAULTED_KEY", value: "fallback" },
      ]);
    }
  });

  it("falls back to a declared default", () => {
    const result = resolveTemplateVariables(template, { REQUIRED_KEY: "set" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.values).toContainEqual({ key: "DEFAULTED_KEY", value: "fallback" });
    }
  });

  it("omits an optional variable with no value and no default", () => {
    const result = resolveTemplateVariables(template, { REQUIRED_KEY: "set" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.values.some((value) => value.key === "OPTIONAL_KEY")).toBe(false);
    }
  });

  it("refuses a missing required value", () => {
    const result = resolveTemplateVariables(template, { REQUIRED_KEY: "   " });
    expect(result).toEqual({ ok: false, error: "Required key is required." });
  });

  it("refuses a key the template does not declare", () => {
    const result = resolveTemplateVariables(template, {
      REQUIRED_KEY: "set",
      INJECTED_KEY: "nope",
    });
    expect(result).toEqual({
      ok: false,
      error: "INJECTED_KEY is not a variable of the Example template.",
    });
  });
});
