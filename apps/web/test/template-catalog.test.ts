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
    expect(templates.map((template) => template.id)).toEqual([
      "demo",
      ...SERVICE_TEMPLATES.map((template) => template.id).filter((id) => !["demo"].includes(id)),
    ]);
  });

  it("lets the CDN replace a shipped template with the same id", async () => {
    const updated = {
      version: 1,
      templates: [
        {
          ...one.templates[0],
          id: SERVICE_TEMPLATES[0]?.id ?? "nginx",
          image: "nginx:1.29-alpine",
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(updated), { status: 200 })),
    );
    const templates = await loadServiceTemplates();
    const first = templates.find((template) => template.id === updated.templates[0]?.id);
    expect(first?.image).toBe("nginx:1.29-alpine");
    expect(templates).toHaveLength(SERVICE_TEMPLATES.length);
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
