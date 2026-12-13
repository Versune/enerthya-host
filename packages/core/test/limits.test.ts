import { describe, expect, it } from "vitest";
import { describeLimits, limitsRefusal, nanoCpus } from "../src/resources";
import { ranOutOfMemory } from "../src/runtime";

describe("limits", () => {
  it("reads the way an operator says it", () => {
    expect(describeLimits({ memoryMb: 512, cpuMillis: 1000 })).toBe("512 MB · 1 CPU");
    expect(describeLimits({ memoryMb: 2048, cpuMillis: 1500 })).toBe("2 GB · 1.5 CPUs");
    expect(describeLimits({ memoryMb: 256, cpuMillis: 500 })).toBe("256 MB · 0.5 CPU");
    expect(nanoCpus({ cpuMillis: 250 })).toBe(250_000_000);
  });

  it("refuses what the server does not have, and nothing it cannot know", () => {
    const server = { memoryBytes: 4 * 1024 ** 3, cpus: 2 };
    expect(limitsRefusal({ memoryMb: 4096, cpuMillis: 2000 }, server)).toBeNull();
    expect(limitsRefusal({ memoryMb: 4097, cpuMillis: 100 }, server)).toMatch(/has 4096 MB/);
    expect(limitsRefusal({ memoryMb: 64, cpuMillis: 2100 }, server)).toMatch(/2\.1 CPUs .* has 2/);
    expect(
      limitsRefusal({ memoryMb: 9999, cpuMillis: 9999 }, { memoryBytes: 0, cpus: 0 }),
    ).toBeNull();
  });
});

describe("ranOutOfMemory", () => {
  const client = (states: object[]) =>
    ({
      getContainer: () => ({
        inspect: async () => {
          const next = states.length > 1 ? states.shift() : states[0];
          if (!next) throw new Error("no such container");
          return next;
        },
      }),
    }) as never;
  const running = { State: { Running: true, OOMKilled: false } };

  it("asks again while the container keeps restarting, because the mark is short-lived", async () => {
    expect(
      await ranOutOfMemory(
        client([
          { ...running, RestartCount: 3 },
          { State: { Running: false, OOMKilled: true }, RestartCount: 3 },
        ]),
        "c1",
      ),
    ).toBe(true);
  });

  it("does not blame the memory of a container that runs, or that is gone", async () => {
    expect(await ranOutOfMemory(client([{ ...running, RestartCount: 0 }]), "c1")).toBe(false);
    expect(await ranOutOfMemory(client([]), "c1")).toBe(false);
  });
});
