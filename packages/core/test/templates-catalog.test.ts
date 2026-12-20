import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { parseServiceCatalog, SERVICE_TEMPLATES } from "../src/templates";

describe("the catalog published to the CDN", () => {
  it("is generated from the shipped templates", async () => {
    const catalog = JSON.parse(
      await readFile(new URL("../../../catalog/templates.json", import.meta.url), "utf8"),
    );

    expect(parseServiceCatalog(catalog)).toEqual(SERVICE_TEMPLATES);
  });
});
