/**
 * Folders inside a container whose content outlives a deployment. Each one is a
 * Docker volume the worker creates; nothing here touches a host path. Free of
 * node imports, so the panel's form can apply the same rule.
 */
export const MAX_DATA_PATHS = 8;

const RESERVED = ["/proc", "/sys", "/dev"];

/** Why this folder cannot hold data, or null when it can. */
export function dataPathRefusal(path: string): string | null {
  if (!path.startsWith("/")) return "Use an absolute path inside the container.";
  // ":" separates a mount's parts, and the rest has no place in a folder name.
  if (!/^[A-Za-z0-9/._-]+$/.test(path) || path.length > 120) {
    return "Use letters, numbers, dots, dashes and underscores, up to 120 characters.";
  }
  const segments = path.slice(1).split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return 'Write the folder without a trailing slash, "." or "..".';
  }
  if (RESERVED.some((root) => path === root || path.startsWith(`${root}/`))) {
    return "The system owns that folder; choose the one the application writes to.";
  }
  return null;
}

/**
 * The volume behind a folder. It carries the application id, and "_" is escaped
 * so that two different folders never share a name: /a/b is a_-b, /a-b is a-b.
 */
export function dataVolumeName(applicationId: string, path: string): string {
  const key = path.slice(1).replaceAll("_", "__").replaceAll("/", "_-");
  return `enerthya-app-${applicationId}-${key}`;
}
