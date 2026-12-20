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

const STATE_APPS_ROOT = "/data/enerthya/apps";

/**
 * Collapses the spellings Linux resolves to the same path (`//etc`, `/./etc`)
 * and refuses `..` outright. Kept free of `node:path` so the panel's client
 * bundle can import the schema that uses it.
 */
function canonicalPath(source: string): string | null {
  if (!source.startsWith("/") || source.includes("\0")) return null;
  const parts: string[] = [];
  for (const segment of source.split("/")) {
    if (segment === "..") return null;
    if (segment === "" || segment === ".") continue;
    parts.push(segment);
  }
  return parts.length > 0 ? `/${parts.join("/")}` : null;
}

/**
 * The source must already be in canonical form. Rejecting anything that
 * canonicalisation would change closes the alias spellings Linux resolves to a
 * forbidden path: `/.`, `/./etc`, `//etc`, `/.//etc`, `//var/run/docker.sock`.
 */
export function normalizeMountSource(source: string): string | null {
  const canonical = canonicalPath(source);
  if (!canonical || canonical !== source) return null;
  return canonical;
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
    FORBIDDEN_MOUNT_ROOTS.some((root) => normalized === root || normalized.startsWith(`${root}/`))
  ) {
    return false;
  }

  // Default-deny: the only bind mount a tenant may have is inside its own
  // directory under the install state root. Anything else — /mnt, /opt, the
  // install .env, another application — is refused, even when it looks harmless.
  if (!normalized.startsWith(`${STATE_APPS_ROOT}/`)) return false;

  const rest = normalized.slice(STATE_APPS_ROOT.length + 1);
  const [owner, ...tail] = rest.split("/");
  if (!owner || tail.length === 0) return false; // the app directory itself is not mountable
  if (applicationId !== undefined && owner !== applicationId) return false;

  return true;
}
