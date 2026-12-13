import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type ComposeIssue,
  type ComposeService,
  type ComposeStack,
  composeVolumeName,
  legacyComposeVolumeName,
  parseCompose,
} from "@enerthya/core/compose";
import { inspectVolume, isVolumeMountedBy, type RuntimeConnection } from "@enerthya/core/runtime";

/**
 * The file names a repository may use for its stack, in the order they are
 * tried. Compose itself accepts all three; picking one deterministically means
 * two files in the same repository cannot silently disagree about what is
 * being deployed.
 */
export const COMPOSE_FILE_NAMES = ["docker-compose.yml", "compose.yaml", "docker-compose.yaml"];

/** The first compose file at the checkout root, or null when there is none. */
export async function findComposeFile(dir: string): Promise<string | null> {
  for (const name of COMPOSE_FILE_NAMES) {
    const path = join(dir, name);
    try {
      await access(path);
      return path;
    } catch {
      // Try the next name; no file is not an error until all are missing.
    }
  }
  return null;
}

/**
 * The message a rejected file produces. The first issue is the one worth
 * showing: it names the key the file got wrong, so the fix is local.
 */
export function composeIssueMessage(issue: ComposeIssue): string {
  const at = issue.path ? ` at ${issue.path}` : "";
  return `The compose file was rejected${at}: ${issue.message}`;
}

/**
 * Reads the stack this deployment will run. A file with issues fails before
 * anything is created, so a rejected file never leaves half a stack behind.
 */
export async function readComposeStack(dir: string): Promise<{
  stack: ComposeStack;
  file: string;
}> {
  const file = await findComposeFile(dir);
  if (!file) {
    throw new Error(
      `No compose file was found at the repository root (looked for ${COMPOSE_FILE_NAMES.join(", ")}).`,
    );
  }

  const text = await readFile(file, "utf8");
  const { stack, issues } = parseCompose(text);
  if (!stack) {
    throw new Error(
      composeIssueMessage(
        issues[0] ?? { path: "", message: "the file could not be read as a compose stack" },
      ),
    );
  }

  return { stack, file };
}

/**
 * Which Docker volume holds each volume of the file.
 *
 * Earlier releases named volumes after the slug, which two stacks can share.
 * The label says which application created one, so its owner keeps using it and
 * every other application gets its own. An application that is still mounting a
 * volume it does not own is refused: moving it would start it on an empty
 * volume and then hand it the traffic.
 */
export async function resolveComposeVolumes(
  client: RuntimeConnection["client"],
  application: { id: string; slug: string },
  names: string[],
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  for (const name of names) {
    const own = composeVolumeName(application.id, name);
    const legacy = legacyComposeVolumeName(application.slug, name);
    const earlier = (await inspectVolume(client, own)) ? null : await inspectVolume(client, legacy);

    if (earlier?.labels["enerthya.application"] === application.id) {
      resolved.set(name, legacy);
      continue;
    }
    if (earlier && (await isVolumeMountedBy(client, application.id, legacy))) {
      throw new Error(
        `The volume "${name}" is stored in ${legacy}, which another application created and may also be writing to. ` +
          "Deploying now would start this one with an empty volume, so nothing was changed. " +
          `Stop the writers, copy the data to ${own}, then deploy again: ` +
          `docker run --rm -v ${legacy}:/from:ro -v ${own}:/to alpine cp -a /from/. /to/`,
      );
    }
    resolved.set(name, own);
  }
  return resolved;
}

/** The mount the service's short `name:/path` entry becomes in Docker. */
export function composeVolumeMounts(
  volumes: Map<string, string>,
  service: ComposeService,
): { source: string; target: string }[] {
  return service.volumes.map((volume) => {
    const source = volumes.get(volume.name);
    if (!source) throw new Error(`The volume ${volume.name} was not prepared.`);
    return { source, target: volume.target };
  });
}

/**
 * Panel variables and the service's own environment, one entry per key. The
 * file wins for a key it writes: the repository is the service's definition,
 * and the panel supplies the rest.
 */
export function mergeServiceEnvironment(
  runtime: string[],
  environment: Record<string, string>,
): string[] {
  const merged = new Map<string, string>();
  for (const entry of runtime) {
    const at = entry.indexOf("=");
    if (at > 0) merged.set(entry.slice(0, at), entry.slice(at + 1));
  }
  for (const [key, value] of Object.entries(environment)) merged.set(key, value);
  return [...merged].map(([key, value]) => `${key}=${value}`);
}
