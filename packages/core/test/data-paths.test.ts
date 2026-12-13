import { describe, expect, it } from "vitest";
import { dataPathRefusal, dataVolumeName } from "../src/data-paths";
import { SERVICE_TEMPLATES } from "../src/templates";

describe("dataPathRefusal", () => {
  it("accepts the folders applications write to", () => {
    for (const path of ["/data", "/app/data", "/home/node/.n8n", "/var/lib/grafana"]) {
      expect(dataPathRefusal(path)).toBeNull();
    }
    for (const template of SERVICE_TEMPLATES) {
      for (const path of template.dataPaths) expect(dataPathRefusal(path)).toBeNull();
    }
  });

  it("refuses what is not one plain folder", () => {
    for (const path of [
      "",
      "/",
      "data",
      "/data/",
      "//data",
      "/app/../etc",
      "/app/./data",
      "/data:/etc",
      "/my data",
      "/proc",
      "/sys/fs",
      `/${"a".repeat(130)}`,
    ]) {
      expect(dataPathRefusal(path), path).not.toBeNull();
    }
  });
});

describe("dataVolumeName", () => {
  it("never gives two folders, or two applications, the same volume", () => {
    const paths = ["/a/b", "/a-b", "/a_b", "/a_-b", "/a__b", "/a/-b", "/a.b"];
    expect(new Set(paths.map((path) => dataVolumeName("app-1", path))).size).toBe(paths.length);
    expect(dataVolumeName("app-1", "/data")).not.toBe(dataVolumeName("app-2", "/data"));
    expect(dataVolumeName("app-1", "/var/lib/grafana")).toBe(
      "enerthya-app-app-1-var_-lib_-grafana",
    );
  });
});
