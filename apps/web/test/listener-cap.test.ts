import { describe, expect, it } from "vitest";
import {
  acquireListenerSlot,
  activeListenerSlots,
  MAX_CONCURRENT_LISTENERS,
} from "@/lib/listener-cap";

describe("listener cap", () => {
  it("admits up to the cap and refuses the next stream", () => {
    const releases: (() => void)[] = [];
    for (let i = 0; i < MAX_CONCURRENT_LISTENERS; i += 1) {
      const release = acquireListenerSlot();
      expect(release).not.toBeNull();
      if (release) releases.push(release);
    }
    expect(activeListenerSlots()).toBe(MAX_CONCURRENT_LISTENERS);
    expect(acquireListenerSlot()).toBeNull();

    releases[0]?.();
    expect(activeListenerSlots()).toBe(MAX_CONCURRENT_LISTENERS - 1);
    const extra = acquireListenerSlot();
    expect(extra).not.toBeNull();

    extra?.();
    for (const release of releases.slice(1)) release();
    releases[0]?.();
    expect(activeListenerSlots()).toBe(0);
  });

  it("treats a double release as one", () => {
    const release = acquireListenerSlot();
    const before = activeListenerSlots();
    release?.();
    release?.();
    expect(activeListenerSlots()).toBe(before - 1);
  });
});
