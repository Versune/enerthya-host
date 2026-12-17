import { describe, expect, it } from "vitest";
import { parseServiceCatalog, SERVICE_TEMPLATES } from "../src/templates";

const nginx = {
  id: "nginx",
  name: "NGINX",
  summary: "Static file server",
  description: "A page.",
  image: "nginx:1.27-alpine",
  port: 80,
  healthcheckPath: "/",
  docsUrl: "https://hub.docker.com/_/nginx",
  dataPaths: [],
  variables: [],
};

describe("parseServiceCatalog", () => {
  it("accepts the catalog shipped with the panel", () => {
    const parsed = parseServiceCatalog({ version: 1, templates: SERVICE_TEMPLATES });
    expect(parsed?.map((template) => template.id)).toEqual(
      SERVICE_TEMPLATES.map((template) => template.id),
    );
  });

  it("drops a field the panel does not run, such as a command", () => {
    const parsed = parseServiceCatalog({
      version: 1,
      templates: [{ ...nginx, command: "rm -rf /" }],
    });
    expect(parsed).toHaveLength(1);
    expect(parsed?.[0]).not.toHaveProperty("command");
  });

  it("refuses a catalog the panel should not trust", () => {
    expect(parseServiceCatalog(null)).toBeNull();
    expect(parseServiceCatalog({ version: 2, templates: [nginx] })).toBeNull();
    expect(parseServiceCatalog({ version: 1, templates: [] })).toBeNull();
    expect(
      parseServiceCatalog({ version: 1, templates: [{ ...nginx, image: "nginx:latest" }] }),
    ).toBeNull();
    expect(parseServiceCatalog({ version: 1, templates: [nginx, nginx] })).toBeNull();
    expect(
      parseServiceCatalog({
        version: 1,
        templates: [{ ...nginx, dataPaths: ["/data/../etc"] }],
      }),
    ).toBeNull();
  });

  it("accepts a catalog larger than the old thirty-two entry cap", () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      ...nginx,
      id: `service-${index}`,
    }));
    expect(parseServiceCatalog({ version: 1, templates: many })).toHaveLength(40);
  });
});
