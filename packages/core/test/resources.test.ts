import { describe, expect, it } from "vitest";
import { logConfig, resourceHostConfig } from "../src/runtime";

describe("resourceHostConfig", () => {
  it("converts MiB to bytes and disables swap at the same ceiling", () => {
    expect(resourceHostConfig({ memoryMb: 512 })).toEqual({
      Memory: 512 * 1024 * 1024,
      MemorySwap: 512 * 1024 * 1024,
    });
  });

  it("passes the CPU and PID limits through", () => {
    expect(resourceHostConfig({ nanoCpus: 1_000_000_000, pidsLimit: 512 })).toEqual({
      NanoCpus: 1_000_000_000,
      PidsLimit: 512,
    });
  });

  it("omits every field when no limit is configured", () => {
    expect(resourceHostConfig({})).toEqual({});
  });
});

describe("logConfig", () => {
  it("rotates the json-file log", () => {
    expect(logConfig()).toEqual({
      Type: "json-file",
      Config: { "max-size": "10m", "max-file": "3" },
    });
  });
});
