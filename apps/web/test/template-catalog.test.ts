import { SERVICE_TEMPLATES } from "@enerthya/core/templates";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadServiceTemplates, SERVICE_TEMPLATES_URL } from "@/lib/template-catalog";

const one = {
  version: 1,
  templates: [
    {
      id: "demo",
      name: "Demo",
      summary: "One template",
      description: "Published on the CDN.",
      image: "demo/app:1.2.3",
      port: 8080,
      healthcheckPath: "/health",
      docsUrl: "https://example.com/demo",
      dataPaths: [],
      variables: [],
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadServiceTemplates", () => {
  it("reads the CDN catalog", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe(SERVICE_TEMPLATES_URL);
      return new Response(JSON.stringify(one), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const templates = await loadServiceTemplates();
    expect(templates.map((template) => template.id)).toEqual(["demo"]);
  });

  it("keeps the shipped catalog when the CDN does not answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("down");
      }),
    );
    expect(await loadServiceTemplates()).toBe(SERVICE_TEMPLATES);
  });

  it("keeps the shipped catalog when the body is not a catalog", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ version: 1, templates: [] }), { status: 200 }),
      ),
    );
    expect(await loadServiceTemplates()).toBe(SERVICE_TEMPLATES);
  });
});
