import { cp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { readProject } from "./project-reader";

/**
 * Nixpacks reads a repository and writes the Dockerfile it did not have. Only
 * that half of it is used: the image is built by the same code as every other
 * one, on this machine or on another server.
 */

/** Where Nixpacks puts what it generates, relative to the build context. */
const GENERATED = ".nixpacks";
/** Without a version in the project Nixpacks picks Node 18, which is unmaintained. */
const DEFAULT_NODE = "24";

/**
 * `build` fails on a project without a plan, after `plan` printed an empty one.
 * Without its cache the Dockerfile needs no BuildKit.
 */
const SCRIPT = [
  'nixpacks plan project --format json "$@" > output/plan.json',
  'nixpacks build project --out output/build --no-cache "$@" > output/printed',
].join(" && ");

export type NixpacksBuild = {
  /** The directory to build, which can be the one folder that holds the project. */
  contextDir: string;
  dockerfile: string;
  buildArgs: Record<string, string>;
  /** What will run, one line per phase, for the deployment log. */
  summary: string[];
};

type Phase = { nixPkgs?: string[]; aptPkgs?: string[]; cmds?: string[] };
type Plan = {
  variables?: Record<string, string>;
  phases?: Record<string, Phase>;
  start?: { cmd?: string };
};

/**
 * Names a Node version in a file when the project has none. Nixpacks 1.41 also
 * takes it from NIXPACKS_NODE_VERSION, but then looks the package up in the
 * archive of its default version, where a newer Node does not exist.
 */
async function nameNodeVersion(
  root: string,
  variables: Record<string, string>,
): Promise<string | null> {
  const files = await readdir(root);
  if (!files.includes("package.json")) return null;
  if (files.includes(".nvmrc") || files.includes(".node-version")) return null;
  try {
    const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
      engines?: { node?: unknown };
    };
    if (manifest.engines?.node) return null;
  } catch {
    // Nixpacks reads it next, and its own message names the problem.
    return null;
  }
  const asked = variables.NIXPACKS_NODE_VERSION;
  await writeFile(join(root, ".node-version"), `${asked ?? DEFAULT_NODE}\n`);
  return asked ? null : `The project names no Node version; using ${DEFAULT_NODE}.`;
}

function summarize(plan: Plan): string[] {
  const order = ["setup", "install", "build"];
  const rank = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length);
  const lines = Object.entries(plan.phases ?? {})
    .sort(([left], [right]) => rank(left) - rank(right) || left.localeCompare(right))
    .map(([name, phase]) => {
      const work = [
        [...(phase.nixPkgs ?? []), ...(phase.aptPkgs ?? [])].join(", "),
        (phase.cmds ?? []).join(" && "),
      ];
      return `${name}: ${work.filter(Boolean).join("; ") || "nothing to do"}`;
    });
  return [...lines, `start: ${plan.start?.cmd}`];
}

/** The folder Nixpacks chose, when the root held nothing but one folder. */
async function contextOf(checkoutDir: string, printed: string): Promise<string> {
  const folder = /^Using subdirectory "([^"]+)"$/m.exec(printed)?.[1];
  if (!folder) return checkoutDir;
  const base = await realpath(checkoutDir);
  const context = await realpath(join(base, folder));
  if (!context.startsWith(`${base}${sep}`)) {
    throw new Error("The project's folder is a link that leaves the repository.");
  }
  return context;
}

/** Turns a checked-out repository into something `buildImage` can build. */
export async function prepareNixpacksBuild(
  id: string,
  checkoutDir: string,
  variables: Record<string, string>,
): Promise<NixpacksBuild> {
  const note = await nameNodeVersion(checkoutDir, variables);

  return readProject(
    { id, checkoutDir, script: SCRIPT, variables },
    async ({ exitCode, printed, outputDir }) => {
      let plan: Plan;
      try {
        plan = JSON.parse(await readFile(join(outputDir, "plan.json"), "utf8")) as Plan;
      } catch {
        throw new Error(`Nixpacks could not read the project: ${printed.join(" ").slice(-600)}`);
      }
      if (Object.keys(plan.phases ?? {}).length === 0) {
        throw new Error(
          "Nixpacks did not recognise this project. It looks at the root of the repository for files such as package.json, requirements.txt, go.mod, composer.json or index.html. Add a Dockerfile and choose that build instead.",
        );
      }
      if (!plan.start?.cmd) {
        throw new Error(
          "Nixpacks found no command that starts this application. Add a start script to package.json, a Procfile, or a build-time variable NIXPACKS_START_CMD.",
        );
      }
      if (exitCode !== 0) {
        throw new Error(`Nixpacks could not plan the build: ${printed.join(" ").slice(-600)}`);
      }

      const contextDir = await contextOf(
        checkoutDir,
        await readFile(join(outputDir, "printed"), "utf8"),
      );
      // Removed first: a repository can bring its own, even as a link.
      await rm(join(contextDir, GENERATED), { recursive: true, force: true });
      await cp(join(outputDir, "build", GENERATED), join(contextDir, GENERATED), {
        recursive: true,
      });
      return {
        contextDir,
        dockerfile: `${GENERATED}/Dockerfile`,
        buildArgs: plan.variables ?? {},
        summary: [...(note ? [note] : []), ...summarize(plan)],
      };
    },
  );
}
