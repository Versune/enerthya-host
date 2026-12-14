/** What one look at a container found. `gone`: the runtime has no such container. */
export type ContainerLook = { up: boolean; restartCount: number; gone: boolean };

/** Looks in a row, one a minute, before anything is believed either way. */
export const LOOKS_TO_BELIEVE = 3;

/**
 * Whether a container is failing, by its last looks: true, false, or null when
 * they do not agree. One that restarts in a loop is often up at the moment it is
 * looked at, so being up counts only when nothing happened since the look before:
 * no restart, and no coming back from being down.
 */
export function isFailing(looks: ContainerLook[]): boolean | null {
  const recent = looks.slice(-LOOKS_TO_BELIEVE);
  if (recent.length < LOOKS_TO_BELIEVE) return null;
  const offset = looks.length - recent.length;
  const down = recent.map((look, index) => {
    const before = looks[offset + index - 1];
    if (look.gone || !look.up) return true;
    return before !== undefined && (!before.up || look.restartCount > before.restartCount);
  });
  if (down.every(Boolean)) return true;
  return down.some(Boolean) ? null : false;
}

/** Share of the limit above which memory is running out, and below which it is not. */
export const MEMORY_HIGH = 0.9;
export const MEMORY_FINE = 0.85;
/** How long it has to stay there: one sample is stored a minute. */
export const MEMORY_WINDOW_MS = 10 * 60_000;
const MEMORY_SAMPLES = 8;

/** The same three answers for the memory of the last ten minutes. */
export function isMemoryHigh(window: {
  samples: number;
  lowest: number;
  highest: number;
}): boolean | null {
  if (window.samples < MEMORY_SAMPLES) return null;
  if (window.lowest >= MEMORY_HIGH) return true;
  return window.highest < MEMORY_FINE ? false : null;
}
