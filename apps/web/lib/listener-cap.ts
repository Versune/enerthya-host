/**
 * One Postgres LISTEN holds a dedicated connection. Without an aggregate cap,
 * enough open tabs (or one scripted loop) exhaust the install's connection
 * budget and every other query waits. Each streaming route takes a slot and
 * releases it when the stream closes.
 */
export const MAX_CONCURRENT_LISTENERS = 32;

let active = 0;

export function acquireListenerSlot(): (() => void) | null {
  if (active >= MAX_CONCURRENT_LISTENERS) return null;
  active += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active = Math.max(0, active - 1);
  };
}

/** Test-only view of the current count. */
export function activeListenerSlots(): number {
  return active;
}
