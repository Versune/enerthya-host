export type Allowance = { turns: number; windowMs: number };

/** Generous for a person asking questions, short for a loop gone wrong. */
export const REQUESTS: Allowance = { turns: 120, windowMs: 60_000 };
/** Deployments and rollbacks together: what nobody asks for by hand. */
export const ACTIONS: Allowance = { turns: 10, windowMs: 60 * 60_000 };

const windows = new Map<string, { endsAt: number; used: number }>();

/** Takes one turn. Returns the seconds to wait, or 0 when it may go on. */
export function takeTurn(
  who: string,
  { turns, windowMs }: Allowance = REQUESTS,
  now = Date.now(),
): number {
  for (const [id, window] of windows) {
    if (now >= window.endsAt) windows.delete(id);
  }
  const window = windows.get(who) ?? { endsAt: now + windowMs, used: 0 };
  if (window.used >= turns) return Math.ceil((window.endsAt - now) / 1000);
  window.used += 1;
  windows.set(who, window);
  return 0;
}

/** Gives a turn back when what it was taken for did not happen. */
export function returnTurn(who: string): void {
  const window = windows.get(who);
  if (window) window.used = Math.max(0, window.used - 1);
}
