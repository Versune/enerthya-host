const WINDOW_MS = 60_000;

/** Generous for a person asking questions, short for a loop gone wrong. */
export const MAX_REQUESTS_PER_MINUTE = 120;

const windows = new Map<string, { startedAt: number; used: number }>();

/** Takes one turn for this key. Returns the seconds to wait, or 0 when it may go on. */
export function takeTurn(keyId: string, now = Date.now()): number {
  for (const [id, window] of windows) {
    if (now - window.startedAt >= WINDOW_MS) windows.delete(id);
  }
  const window = windows.get(keyId) ?? { startedAt: now, used: 0 };
  if (window.used >= MAX_REQUESTS_PER_MINUTE) {
    return Math.ceil((window.startedAt + WINDOW_MS - now) / 1000);
  }
  window.used += 1;
  windows.set(keyId, window);
  return 0;
}
