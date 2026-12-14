import { describe, expect, it } from "vitest";
import { type ContainerLook, isFailing, isMemoryHigh } from "../src/container-health";

const up = (restartCount = 0): ContainerLook => ({ up: true, restartCount, gone: false });
const down = (restartCount = 0): ContainerLook => ({ up: false, restartCount, gone: false });
const gone: ContainerLook = { up: false, restartCount: 0, gone: true };

describe("isFailing", () => {
  it("believes three looks that agree, and nothing less", () => {
    expect(isFailing([down(), down()])).toBeNull();
    expect(isFailing([down(), down(), down()])).toBe(true);
    expect(isFailing([gone, gone, gone])).toBe(true);
    expect(isFailing([up(), up(), up()])).toBe(false);
  });

  it("does not report one restart", () => {
    expect(isFailing([up(), up(1), up(1)])).toBeNull();
    expect(isFailing([up(), down(), up(1), up(1)])).toBeNull();
    expect(isFailing([up(1), up(1), up(1), up(1)])).toBe(false);
  });

  it("sees a loop in a container that is up each time it is looked at", () => {
    expect(isFailing([up(3), up(6), up(9), up(11)])).toBe(true);
    expect(isFailing([up(3), up(6), down(9), up(11)])).toBe(true);
  });

  it("is not fooled by a look that falls right after a restart", () => {
    // The runtime had counted that restart already when it was down.
    expect(isFailing([down(6), down(8), up(8), down(9)])).toBe(true);
    expect(isFailing([down(8), up(8), up(8), up(8)])).toBe(null);
    expect(isFailing([up(8), up(8), up(8), up(8)])).toBe(false);
  });

  it("does not take restarts from before it was watching for new ones", () => {
    expect(isFailing([up(40), up(40), up(40)])).toBe(false);
  });
});

describe("isMemoryHigh", () => {
  it("needs the whole window above the mark", () => {
    expect(isMemoryHigh({ samples: 10, lowest: 0.91, highest: 0.99 })).toBe(true);
    expect(isMemoryHigh({ samples: 10, lowest: 0.5, highest: 0.99 })).toBeNull();
    expect(isMemoryHigh({ samples: 3, lowest: 0.95, highest: 0.99 })).toBeNull();
  });

  it("calls it over only well below the mark, so it does not come and go", () => {
    expect(isMemoryHigh({ samples: 10, lowest: 0.6, highest: 0.88 })).toBeNull();
    expect(isMemoryHigh({ samples: 10, lowest: 0.6, highest: 0.8 })).toBe(false);
  });
});
