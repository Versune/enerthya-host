import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type ComposeIssue,
  type ComposeService,
  type ComposeStack,
  composeVolumeName,
  parseCompose,
} from "@enerthya/core/compose";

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
 * anything is created; a stack with more than one service is refused until the
 * multi-service milestone, because half-starting one is worse than saying so.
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

  if (stack.services.length > 1) {
    const names = stack.services.map((service) => service.name).join(", ");
    throw new Error(
      `This stack declares ${stack.services.length} services (${names}); multi-service stacks arrive in the next milestone. Only a single-service stack can be deployed today.`,
    );
  }

  return { stack, file };
}

/** The one service a milestone-2 stack may contain. */
export function singleService(stack: ComposeStack): ComposeService {
  const service = stack.services[0];
  if (!service) throw new Error("The compose file declares no service.");
  return service;
}

/** The mount the service's short `name:/path` entry becomes in Docker. */
export function composeVolumeMounts(
  slug: string,
  service: ComposeService,
): { source: string; target: string }[] {
  return service.volumes.map((volume) => ({
    source: composeVolumeName(slug, volume.name),
    target: volume.target,
  }));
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
