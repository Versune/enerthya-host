import { describe, expect, it } from "vitest";
import { registryServerAddress } from "../src/registry";
import { MAX_RUNTIME_LOG_CHARS, parseRuntimeLogs } from "../src/runtime-log";

describe("registryServerAddress", () => {
  it("maps Docker Hub names to the index URL", () => {
    expect(registryServerAddress("nginx:1.27-alpine")).toBe("https://index.docker.io/v1/");
    expect(registryServerAddress("owner/app:tag")).toBe("https://index.docker.io/v1/");
  });

  it("keeps the host of an explicit registry", () => {
    expect(registryServerAddress("ghcr.io/owner/app:tag")).toBe("ghcr.io");
    expect(registryServerAddress("localhost:5000/app")).toBe("localhost:5000");
    expect(registryServerAddress("docker://quay.io/team/app@sha256:abc")).toBe("quay.io");
  });
});

describe("parseRuntimeLogs", () => {
  const output = [
    "2026-12-17T03:00:01.000000001Z first line",
    "2026-12-17T03:00:02.000000002Z second line",
    "continuation without timestamp",
    "2026-12-17T03:00:03.000000003Z ",
    "2026-12-17T03:00:04.000000004Z fourth\u0000line",
  ].join("\n");

  it("parses Docker timestamps and ignores lines without one", () => {
    const lines = parseRuntimeLogs(output);
    expect(lines.map((line) => line.message)).toEqual([
      "first line",
      "second line",
      "",
      "fourthline",
    ]);
    expect(lines[0]?.timestamp).toBe("2026-12-17T03:00:01.000000001Z");
    expect(lines[3]?.message).toBe("fourthline");
  });

  it("drops lines at or before the cursor", () => {
    const lines = parseRuntimeLogs(output, "2026-12-17T03:00:02.000000002Z");
    expect(lines.map((line) => line.message)).toEqual(["", "fourthline"]);
  });

  it("keeps only the newest lines up to the limit and clips long ones", () => {
    const many = Array.from(
      { length: 5 },
      (_, i) => `2026-12-17T03:00:0${i}.000000000Z line ${i}`,
    ).join("\n");
    expect(parseRuntimeLogs(many, null, { limit: 2 }).map((line) => line.message)).toEqual([
      "line 3",
      "line 4",
    ]);
    const long = `2026-12-17T03:00:01.000000000Z ${"x".repeat(MAX_RUNTIME_LOG_CHARS + 50)}`;
    expect(parseRuntimeLogs(long)[0]?.message.length).toBe(MAX_RUNTIME_LOG_CHARS);
  });
});
