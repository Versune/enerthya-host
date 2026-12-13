import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeLimits, limitsRefusal, nanoCpus } from "../src/resources";
import { whyContainerStopped } from "../src/runtime";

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

describe("whyContainerStopped", () => {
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
  const up = { Running: true, Restarting: false, OOMKilled: false, ExitCode: 0 };
  const down = { Running: false, Restarting: true, OOMKilled: false, ExitCode: 78 };

  beforeEach(() => {
    // The pauses between looks are not what is being tested.
    vi.stubGlobal("setTimeout", (run: () => void) => queueMicrotask(run));
    return () => vi.unstubAllGlobals();
  });

  it("asks again while the container keeps restarting, because the mark is short-lived", async () => {
    expect(
      await whyContainerStopped(
        client([
          { State: up, RestartCount: 3 },
          { State: { ...down, OOMKilled: true, ExitCode: 137 }, RestartCount: 3 },
        ]),
        "c1",
      ),
    ).toEqual({ outOfMemory: true, exitCode: 137 });
  });

  it("reports the exit code of one that keeps stopping", async () => {
    expect(
      await whyContainerStopped(
        client([
          { State: up, RestartCount: 2 },
          { State: down, RestartCount: 3 },
        ]),
        "c1",
      ),
    ).toEqual({ outOfMemory: false, exitCode: 78 });
  });

  it("does not invent an exit code for one that was up at every look", async () => {
    expect(await whyContainerStopped(client([{ State: up, RestartCount: 4 }]), "c1")).toEqual({
      outOfMemory: false,
      exitCode: null,
    });
  });

  it("does not blame a job that finished its work", async () => {
    const finished = { ...down, Restarting: false, ExitCode: 0 };
    expect(
      await whyContainerStopped(client([{ State: finished, RestartCount: 0 }]), "c1"),
    ).toBeNull();
  });

  it("says nothing about a container that stays up, or that is gone", async () => {
    expect(await whyContainerStopped(client([{ State: up, RestartCount: 0 }]), "c1")).toBeNull();
    expect(await whyContainerStopped(client([]), "c1")).toBeNull();
  });
});
