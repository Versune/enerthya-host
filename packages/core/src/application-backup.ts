import { createHash } from "node:crypto";

/** What one captured data folder held; the shape stored on the backup row. */
export type ApplicationBackupFolderSummary = {
  path: string;
  volume: string;
  files: number;
  bytes: number;
  manifestHash: string;
};

/** Formats one line of a sha256sum listing with a normalised relative path. */
export function manifestEntry(digest: string, path: string): string {
  const relative = path.replace(/^\.\//, "");
  return `${digest.toLowerCase()}  ${relative}`;
}

/**
 * Reads the output of `sha256sum` over a folder (`cd "$1" && find . -type f
 * -exec sha256sum {} \\;`). Lines arrive in any order and with a `./` prefix;
 * both are normalised, and anything that is not a digest is refused so a
 * broken listing cannot compare equal to a real one.
 */
export function parseManifest(output: string): string[] {
  const entries: string[] = [];
  for (const raw of output.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (!match) {
      throw new Error(`The content listing is not a sha256 manifest: ${line.slice(0, 80)}`);
    }
    entries.push(manifestEntry(match[1], match[2]));
  }
  return entries.sort();
}

/**
 * One digest over every file's digest and path. Two folders with the same
 * hash carry the same files with the same contents, whatever order the runtime
 * listed them in.
 */
export function manifestHash(entries: string[]): string {
  return createHash("sha256").update(entries.slice().sort().join("\n")).digest("hex");
}

/** "3 files (12.4 KB) across 2 data folders" — the sentence a backup row carries. */
export function describeApplicationBackup(folders: ApplicationBackupFolderSummary[]): string {
  const files = folders.reduce((total, folder) => total + folder.files, 0);
  const bytes = folders.reduce((total, folder) => total + folder.bytes, 0);
  return `${files} ${files === 1 ? "file" : "files"} (${formatBytes(bytes)}) across ${
    folders.length === 1 ? "1 data folder" : `${folders.length} data folders`
  }`;
}

/** Sizes in the panel's prose: bytes, KB, MB or GB with one decimal. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(1)} ${units[index]}`;
}

/**
 * The folders a restore may touch must be exactly the folders the backup
 * captured: a path added or removed since then would leave an orphan volume or
 * a stale folder behind.
 */
export function foldersMatch(
  captured: readonly string[],
  current: readonly string[] | null | undefined,
): boolean {
  const now = current ?? [];
  if (captured.length !== now.length) return false;
  const currentSet = new Set(now);
  return captured.every((path) => currentSet.has(path));
}

/** The first folder whose content digest differs, or null when all match. */
export function folderMismatch(
  expected: readonly { path: string; manifestHash: string }[],
  actual: Readonly<Record<string, string>>,
): string | null {
  for (const folder of expected) {
    const found = actual[folder.path];
    if (found === undefined) return `the restore did not list the folder ${folder.path}`;
    if (found !== folder.manifestHash)
      return `the content of ${folder.path} differs from the backup`;
  }
  return null;
}
