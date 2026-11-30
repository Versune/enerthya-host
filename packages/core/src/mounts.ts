import { realpath } from "node:fs/promises";
import { posix } from "node:path";

/**
 * Host paths that must never be bind-mounted into a tenant container. The
 * worker runs as root, so a mount is exactly as powerful as root on the host:
 * `/` alone is the whole machine, and `/var/run` carries the container socket.
 */
const FORBIDDEN_MOUNT_ROOTS = [
  "/proc",
  "/sys",
  "/dev",
  "/etc",
  "/root",
  "/boot",
  "/run",
  "/var/run",
  "/var/lib/docker",
  "/var/lib/containers",
  "/home",
] as const;

const STATE_ROOT = "/data/enerthya";
const STATE_APPS_ROOT = "/data/enerthya/apps";

/**
 * The source must already be in canonical form. Rejecting anything that
 * `posix.normalize` would change closes the alias spellings Linux resolves to
 * a forbidden path: `/.`, `/./etc`, `//etc`, `/.//etc`, `//var/run/docker.sock`.
 */
export function normalizeMountSource(source: string): string | null {
  if (!source.startsWith("/") || source.includes("\0")) return null;
  const normalized = posix.normalize(source);
  if (normalized !== source) return null;
  if (normalized === "/") return null;
  return normalized;
}

/**
 * Whether a bind source may reach a tenant container. Paths under the install
 * state root are only mountable from that application's own directory, because
 * the install `.env`, backups and source tree live beside it.
 *
 * `applicationId` is optional so the web schema, which runs before the id is
 * assigned, can enforce the shape. The worker passes the id and enforces it.
 */
export function isPermittedMountSource(source: string, applicationId?: string): boolean {
  const normalized = normalizeMountSource(source);
  if (!normalized) return false;

  if (
    FORBIDDEN_MOUNT_ROOTS.some(
      (root) => normalized === root || normalized.startsWith(`${root}/`),
    )
  ) {
    return false;
  }

  if (normalized === STATE_ROOT) return false;
  if (normalized.startsWith(`${STATE_ROOT}/`)) {
    if (!normalized.startsWith(`${STATE_APPS_ROOT}/`)) return false;
    const rest = normalized.slice(STATE_APPS_ROOT.length + 1);
    const [owner] = rest.split("/");
    if (!owner) return false;
    if (applicationId !== undefined && owner !== applicationId) return false;
  }

  return true;
}

/**
 * Resolves symlinks before the final decision. A link that exists on disk is
 * checked by its target; a path that does not exist yet is checked as written.
 * Returns the resolved source, or null when it must be refused.
 */
export async function resolvePermittedMountSource(
  source: string,
  applicationId?: string,
): Promise<string | null> {
  const resolved = await realpath(source).catch(() => source);
  if (!isPermittedMountSource(source, applicationId)) return null;
  if (!isPermittedMountSource(resolved, applicationId)) return null;
  return resolved;
}
