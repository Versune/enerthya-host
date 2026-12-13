import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";
import { readProject } from "./project-reader";

/**
 * Railpack reads a repository and writes a plan that only BuildKit can run,
 * through a frontend image of the same version. That needs a BuildKit client,
 * so this is the one build that does not go through the plain Docker API.
 */
export const RAILPACK_VERSION = "0.46.1";
const FRONTEND = `ghcr.io/railwayapp/railpack-frontend:v${RAILPACK_VERSION}@sha256:b496b103f716c43992c61bb525411f505942136811c336b30329421a038a59ef`;

const SCRIPT =
  'exec railpack prepare project --plan-out output/plan.json --info-out output/info.json --hide-pretty-plan --error-missing-start "$@"';
/** What it exits with when the network failed and nothing is wrong with the project. */
const WORTH_RETRYING = 75;
const BUILD_TIMEOUT_MS = 30 * 60_000;
const ERROR_LINES = 15;

type Info = {
  resolvedPackages?: Record<string, { name?: string; resolvedVersion?: string }>;
  logs?: { Level?: string; Msg?: string }[];
};
type Plan = {
  steps?: { name?: string; commands?: { cmd?: string }[] }[];
  deploy?: { startCommand?: string };
};

export type RailpackPlan = { plan: string; summary: string[] };

function summarize(info: Info, plan: Plan): string[] {
  const packages = Object.values(info.resolvedPackages ?? {})
    .map((entry) => `${entry.name} ${entry.resolvedVersion}`)
    .join(", ");
  const steps = (plan.steps ?? [])
    .filter((step) => !step.name?.startsWith("packages:"))
    .map((step) => {
      const commands = (step.commands ?? []).flatMap(({ cmd }) => (cmd ? [cmd] : []));
      return `${step.name}: ${commands.join(" && ") || "nothing to do"}`;
    });
  return [
    ...(packages ? [`packages: ${packages}`] : []),
    ...steps,
    `start: ${plan.deploy?.startCommand}`,
  ];
}

export async function readRailpackPlan(
  id: string,
  checkoutDir: string,
  variables: Record<string, string>,
): Promise<RailpackPlan> {
  for (let attempt = 1; ; attempt += 1) {
    const result = await readProject(
      // It asks which versions exist before it writes the plan.
      { id, checkoutDir, script: SCRIPT, variables, internet: true },
      async ({ exitCode, printed, outputDir }) => {
        const read = (name: string) => readFile(join(outputDir, name), "utf8").catch(() => "");
        const info = JSON.parse((await read("info.json")) || "{}") as Info;
        if (exitCode === 0) {
          const plan = await read("plan.json");
          return { plan, summary: summarize(info, JSON.parse(plan) as Plan) };
        }
        if (exitCode === WORTH_RETRYING && attempt === 1) return null;
        const said = info.logs?.filter((entry) => entry.Level === "error").at(-1)?.Msg;
        // Its message goes on with a list of languages and of every file.
        const reason =
          said?.split("\n\n")[0] ??
          `Railpack could not plan the build: ${printed.join(" ").slice(-600)}`;
        throw new Error(
          `${reason} Add what it needs, or a Dockerfile and choose that build instead.`,
        );
      },
    );
    if (result) return result;
  }
}

/** Builds a plan on the daemon behind `daemonHost` and leaves the image there. */
export async function buildRailpackImage({
  daemonHost,
  contextDir,
  plan,
  image,
  cacheKey,
  variables,
}: {
  daemonHost: string;
  contextDir: string;
  plan: string;
  image: string;
  /** Keeps one application's build cache apart from another's. */
  cacheKey: string;
  variables: Record<string, string>;
}): Promise<void> {
  const home = await mkdtemp(join(tmpdir(), "enerthya-buildx-"));
  try {
    const planFile = join(home, "railpack-plan.json");
    await writeFile(planFile, plan);

    // Values go through the environment under names of our own: one called
    // DOCKER_HOST would otherwise choose where this builds.
    const entries = Object.entries(variables);
    const secrets = entries.flatMap(([name], index) => [
      ...["--secret", `id=${name},env=ENERTHYA_SECRET_${index}`],
    ]);
    const values = Object.fromEntries(
      entries.map(([, value], index) => [`ENERTHYA_SECRET_${index}`, value]),
    );
    const secretsHash = createHash("sha256").update(JSON.stringify(entries)).digest("hex");

    const build = execa(
      "docker-buildx",
      [
        ...["build", "--builder", "default", "--progress", "plain"],
        ...["--build-arg", `BUILDKIT_SYNTAX=${FRONTEND}`],
        ...["--build-arg", `cache-key=${cacheKey}`],
        ...["--build-arg", `secrets-hash=${secretsHash}`],
        ...secrets,
        ...["-f", planFile, "-t", image, contextDir],
      ],
      {
        env: {
          ...values,
          PATH: process.env.PATH,
          HOME: home,
          DOCKER_CONFIG: home,
          DOCKER_HOST: daemonHost,
        },
        extendEnv: false,
        all: true,
        // The output of a long build is not kept, only its end.
        buffer: false,
        timeout: BUILD_TIMEOUT_MS,
        reject: false,
      },
    );
    const last: string[] = [];
    for await (const line of build.iterable({ from: "all" })) {
      last.push(line);
      if (last.length > ERROR_LINES) last.shift();
    }
    const result = await build;
    if (result.exitCode === 0) return;
    if (result.code === "ENOENT") {
      throw new Error("The BuildKit client is not installed where the worker runs.");
    }
    if (result.timedOut) throw new Error("The build failed: it took longer than 30 minutes.");
    throw new Error(`The build failed: ${last.join("\n").trim() || result.shortMessage}`);
  } finally {
    await rm(home, { recursive: true, force: true }).catch(() => undefined);
  }
}
