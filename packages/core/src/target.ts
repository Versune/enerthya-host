/**
 * Placement rules for a deployment target, shared by the panel (which refuses
 * an unusable choice at creation and enqueue time) and the worker (which
 * refuses a rollback the target host cannot serve). Pure functions: the
 * database lookups live in `@enerthya/db`, the wording lives here, so the two
 * callers cannot drift apart.
 */

/**
 * How old a successful probe may be before a deploy is refused. A host that
 * stopped answering is cheaper to catch here than after a build: the deploy
 * would fail anyway, and a stale `ready` would hide why. Fifteen minutes is
 * two probe cycles of a human clicking "Test", so it does not ask for a cron.
 */
export const TARGET_PROBE_MAX_AGE_MS = 15 * 60_000;

export type DeployableServer = {
  id: string;
  name: string;
  isLocal: boolean;
  status: "pending" | "ready" | "unreachable";
  lastProbeAt: Date | null;
};

/**
 * Why this server cannot receive a deployment right now, or null when it can.
 *
 * The local row is always allowed: the worker's own `connectRuntime` is its
 * probe, and a deploy to this machine never crosses SSH. A remote row has to
 * carry a recent successful probe, because the probe is the only evidence the
 * panel has that the key, the host key and the daemon still line up.
 */
export function targetRefusal(
  server: DeployableServer,
  now: Date = new Date(),
  maxAgeMs: number = TARGET_PROBE_MAX_AGE_MS,
): string | null {
  if (server.isLocal) return null;

  if (server.status !== "ready") {
    return `The server ${server.name} has not passed a connection test. Test it on the Servers page before deploying there.`;
  }
  if (!server.lastProbeAt) {
    return `The server ${server.name} has no recorded probe. Test it on the Servers page before deploying there.`;
  }

  const age = now.getTime() - server.lastProbeAt.getTime();
  if (age > maxAgeMs) {
    const minutes = Math.max(1, Math.round(age / 60_000));
    return `The server ${server.name} was last tested ${minutes} minutes ago. Test it again before deploying: an unreachable host would fail the deploy after it started.`;
  }
  return null;
}

/**
 * A rollback runs the image an earlier deployment built. That image is a tag
 * on one daemon, so a rollback onto a different server would pull a reference
 * that does not exist there — or, worse, a stranger's image with the same tag.
 * Refuse instead of deploying something else.
 */
export function rollbackRefusal(input: {
  /** The tag the earlier deployment served; null for an ordinary deploy. */
  image: string | null;
  /** The host the image was built on; "local" for this machine. */
  rollbackHost: string | null;
  /** The host this deployment would run on; "local" for this machine. */
  targetHost: string | null;
}): string | null {
  if (!input.image || !input.rollbackHost) return null;
  if (input.rollbackHost === input.targetHost) return null;
  return `The image ${input.image} was built on another server. A rollback runs only on the host that still holds that image; deploy the application again to build it here.`;
}

/**
 * Host bind mounts are refused on a remote server: the path belongs to this
 * machine, and on a host this install does not own, none of the permitted
 * paths mean anything. Named volumes are fine — Enerthya creates them on the
 * daemon that will use them.
 */
export function bindMountRefusal(
  volumes: { source: string; target: string }[] | null | undefined,
  isRemote: boolean,
): string | null {
  if (!isRemote) return null;
  const first = volumes?.[0];
  if (!first) return null;
  return `A remote application cannot mount ${first.source}: host paths belong to the machine the panel runs on. Remove the mount, or use a named volume.`;
}
