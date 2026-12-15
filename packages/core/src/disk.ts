/**
 * A remote host that is out of disk fails a build, a pull or a start with the
 * daemon's "no space left on device", after the work has begun. Asking first
 * turns that into one clear refusal before anything is pulled or built.
 */

/** Below this, a pull or a build of an ordinary image is likely to run out. */
export const MIN_FREE_DISK_BYTES = 2 * 1024 ** 3;

/**
 * Free space where the daemon keeps its images and containers: Docker's own
 * root directory, or `/` when the daemon does not say. Fixed text, nothing from
 * a request: `df -P` prints a header, then one line per filesystem.
 */
export const DISK_FREE_COMMAND = [
  "root=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null)",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: shell expansion, not TypeScript.
  'df -P -k "${root:-/}"',
].join("; ");

/** The available bytes in `df -P -k` output, or null when it is not readable. */
export function parseDiskFree(output: string): number | null {
  const rows = output
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^Filesystem\b/i.test(line));
  // A long device name wraps onto its own line; the numbers stay together on the last one.
  const fields = (rows.at(-1) ?? "").split(/\s+/);
  const numbers = fields.filter((field) => /^\d+$/.test(field));
  if (numbers.length < 3) return null;
  const available = Number(numbers[2]);
  return Number.isFinite(available) ? available * 1024 : null;
}

function gigabytes(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** Why a deployment should not start on a host with this much free, or null. */
export function diskRefusal(
  freeBytes: number | null,
  serverName: string,
  minimum = MIN_FREE_DISK_BYTES,
): string | null {
  if (freeBytes === null || freeBytes >= minimum) return null;
  return `${serverName} has ${gigabytes(freeBytes)} free where Docker keeps its images; a deployment needs at least ${gigabytes(minimum)}. Free space on that host (docker image prune removes unused images) and deploy again.`;
}
