import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectReading } from "../src/project-reader";

const read = vi.fn();
const answer = {
  plan: "",
  printed: "",
  exitCode: 0,
  log: [] as string[],
};

// Stands in for the container: what Nixpacks writes is already in `outputDir`.
vi.mock("../src/project-reader", () => ({
  readProject: async (
    options: { checkoutDir: string },
    use: (reading: ProjectReading) => Promise<unknown>,
  ) => {
    read({
      ...options,
      nodeVersion: await readFile(join(options.checkoutDir, ".node-version"), "utf8").catch(
        () => null,
      ),
    });
    const outputDir = await mkdtemp(join(tmpdir(), "enerthya-output-"));
    await mkdir(join(outputDir, "build/.nixpacks"), { recursive: true });
    await writeFile(join(outputDir, "build/.nixpacks/Dockerfile"), "FROM generated\n");
    await writeFile(join(outputDir, "plan.json"), answer.plan);
    await writeFile(join(outputDir, "printed"), answer.printed);
    return use({ exitCode: answer.exitCode, printed: answer.log, outputDir });
  },
}));

const { prepareNixpacksBuild } = await import("../src/nixpacks");

const plan = {
  variables: { NODE_ENV: "production", API_KEY: "s3cret" },
  phases: {
    build: { cmds: ["npm run build"] },
    setup: { nixPkgs: ["nodejs_24", "npm-9_x"] },
    install: { cmds: ["npm ci"] },
  },
  start: { cmd: "npm run start" },
};

describe("prepareNixpacksBuild", () => {
  let repository = "";
  const prepare = (variables: Record<string, string> = {}) =>
    prepareNixpacksBuild("dep-1", repository, variables);
  beforeEach(async () => {
    repository = await mkdtemp(join(tmpdir(), "enerthya-repo-"));
    await writeFile(join(repository, "package.json"), '{"scripts":{"start":"node ."}}');
    read.mockReset();
    Object.assign(answer, { plan: JSON.stringify(plan), printed: "", exitCode: 0, log: [] });
  });
  afterEach(() => rm(repository, { recursive: true, force: true }));

  it("gives the build its Dockerfile and every variable the plan declares", async () => {
    const build = await prepare({ API_KEY: "s3cret" });
    expect(build).toMatchObject({
      contextDir: repository,
      dockerfile: ".nixpacks/Dockerfile",
      buildArgs: plan.variables,
    });
    expect(await readFile(join(repository, ".nixpacks/Dockerfile"), "utf8")).toContain("generated");
    expect(build.summary).toEqual([
      "The project names no Node version; using 24.",
      "setup: nodejs_24, npm-9_x",
      "install: npm ci",
      "build: npm run build",
      "start: npm run start",
    ]);
    expect(build.summary.join()).not.toContain("s3cret");
    // The classic builder has no cache mounts, and it needs no network to plan.
    expect(read.mock.calls[0]?.[0].script).toContain("--no-cache");
    expect(read.mock.calls[0]?.[0].internet).toBeFalsy();
  });

  it("names the Node version in a file, where Nixpacks looks for the package too", async () => {
    await prepare();
    expect(read.mock.calls[0]?.[0].nodeVersion).toBe("24\n");
    await rm(join(repository, ".node-version"));
    const asked = await prepare({ NIXPACKS_NODE_VERSION: "22" });
    expect(read.mock.calls[1]?.[0].nodeVersion).toBe("22\n");
    expect(asked.summary[0]).not.toMatch(/names no Node version/);
  });

  it.each([
    ["package.json", '{"engines":{"node":">=20"}}'],
    [".nvmrc", "22"],
  ])("leaves the version a project names in %s alone", async (file, content) => {
    await writeFile(join(repository, file), content);
    await prepare();
    expect(read.mock.calls[0]?.[0].nodeVersion).toBeNull();
  });

  it("does not write through a .nixpacks link the repository brought", async () => {
    await mkdir(join(repository, "target"));
    await symlink("target", join(repository, ".nixpacks"));
    await prepare();
    await expect(readFile(join(repository, "target/Dockerfile"))).rejects.toThrow(/ENOENT/);
    expect(await readFile(join(repository, ".nixpacks/Dockerfile"), "utf8")).toContain("generated");
  });

  it("builds from the one folder that holds the project, unless it leads away", async () => {
    await mkdir(join(repository, "site"));
    answer.printed = 'Using subdirectory "site"\n╔═══ Nixpacks ═══╗';
    expect((await prepare()).contextDir).toBe(join(repository, "site"));

    await rm(join(repository, "site"), { recursive: true });
    await symlink(tmpdir(), join(repository, "site"));
    await expect(prepare()).rejects.toThrow(/leaves the repository/);
  });

  it.each([
    ["nothing it knows", { phases: {} }, /did not recognise/],
    ["no start command", { phases: { setup: {} } }, /NIXPACKS_START_CMD/],
  ])("explains a project with %s", async (_case, unplanned, message) => {
    Object.assign(answer, { plan: JSON.stringify(unplanned), exitCode: 1 });
    await expect(prepare()).rejects.toThrow(message);
  });

  it("repeats what Nixpacks said when there is no plan at all", async () => {
    Object.assign(answer, { plan: "", exitCode: 1, log: ["Error: package.json is not valid"] });
    await expect(prepare()).rejects.toThrow(/package\.json is not valid/);
  });
});
