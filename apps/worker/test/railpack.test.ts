import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectReading } from "../src/project-reader";

const answers: { exitCode: number; info: unknown; plan: unknown }[] = [];
const read = vi.fn();
const ran = vi.fn();
const build = { lines: [] as string[], result: { exitCode: 0 } as Record<string, unknown> };

vi.mock("../src/project-reader", () => ({
  readProject: async (options: unknown, use: (reading: ProjectReading) => Promise<unknown>) => {
    read(options);
    const answer = answers.shift();
    if (!answer) throw new Error("no answer left");
    const outputDir = await mkdtemp(join(tmpdir(), "enerthya-output-"));
    await writeFile(join(outputDir, "info.json"), JSON.stringify(answer.info));
    await writeFile(join(outputDir, "plan.json"), JSON.stringify(answer.plan));
    return use({ exitCode: answer.exitCode, printed: ["printed"], outputDir });
  },
}));
vi.mock("execa", () => ({
  execa: (file: string, args: string[], options: Record<string, unknown>) => {
    ran(file, args, options);
    return Object.assign(Promise.resolve(build.result), {
      iterable: async function* () {
        yield* build.lines;
      },
    });
  },
}));

const { buildRailpackImage, RAILPACK_VERSION, readRailpackPlan } = await import("../src/railpack");

const good = {
  exitCode: 0,
  info: { resolvedPackages: { node: { name: "node", resolvedVersion: "26.13.1" } } },
  plan: {
    steps: [
      { name: "packages:mise", commands: [{ cmd: "mise install" }] },
      { name: "install", commands: [{ cmd: "npm ci" }] },
      { name: "build", commands: [{ cmd: "npm run build" }] },
    ],
    deploy: { startCommand: "npm run start" },
  },
};

describe("readRailpackPlan", () => {
  beforeEach(() => {
    answers.length = 0;
    read.mockReset();
  });

  it("returns the plan and says what will run", async () => {
    answers.push(good);
    const { plan, summary } = await readRailpackPlan("dep-1", "/repo", {});
    expect(JSON.parse(plan)).toEqual(good.plan);
    expect(summary).toEqual([
      "packages: node 26.13.1",
      "install: npm ci",
      "build: npm run build",
      "start: npm run start",
    ]);
  });

  it("tries once more when only the network failed", async () => {
    answers.push({ exitCode: 75, info: {}, plan: {} }, good);
    await expect(readRailpackPlan("dep-1", "/repo", {})).resolves.toBeTruthy();
    answers.push({ exitCode: 75, info: {}, plan: {} }, { exitCode: 75, info: {}, plan: {} });
    await expect(readRailpackPlan("dep-1", "/repo", {})).rejects.toThrow(/could not plan/);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("gives its reason without the list of every language and file", async () => {
    const Msg = "Railpack could not determine how to build the app.\n\nThe following languages…";
    answers.push({ exitCode: 1, info: { logs: [{ Level: "error", Msg }] }, plan: {} });
    const failure = await readRailpackPlan("dep-1", "/repo", {}).catch((error: Error) => error);
    expect(String(failure)).toMatch(/could not determine how to build the app\. Add what/);
  });
});

describe("buildRailpackImage", () => {
  const run = (variables: Record<string, string> = {}, ownBuilder = false) =>
    buildRailpackImage({
      daemonHost: "unix:///tmp/daemon.sock",
      ownBuilder,
      contextDir: "/repo",
      plan: "{}",
      image: "enerthya/shop:1",
      cacheKey: "app-1",
      labels: { "enerthya.application": "app-1" },
      variables,
    });
  beforeEach(() => {
    ran.mockReset();
    build.lines = [];
    build.result = { exitCode: 0 };
  });

  it("keeps values out of the arguments, and lets none choose the daemon", async () => {
    await run({ API_KEY: "s3cret", DOCKER_HOST: "tcp://elsewhere:2375" });
    const [file, args, options] = ran.mock.calls[0] as [
      string,
      string[],
      { env: Record<string, string>; extendEnv: boolean },
    ];
    expect(file).toBe("docker-buildx");
    expect(args.join(" ")).not.toMatch(/s3cret|elsewhere/);
    expect(args).toEqual(
      expect.arrayContaining([
        "id=API_KEY,env=ENERTHYA_SECRET_0",
        "id=DOCKER_HOST,env=ENERTHYA_SECRET_1",
        "cache-key=app-1",
        "enerthya.application=app-1",
      ]),
    );
    expect(options.extendEnv).toBe(false);
    expect(options.env).toMatchObject({
      DOCKER_HOST: "unix:///tmp/daemon.sock",
      ENERTHYA_SECRET_0: "s3cret",
    });
  });

  it("builds in the daemon, or in a builder it can find again and loads the image", async () => {
    await run();
    expect(ran).toHaveBeenCalledTimes(1);
    expect((ran.mock.calls[0] as [string, string[]])[1].join(" ")).toContain("--builder default");

    ran.mockReset();
    await run({}, true);
    const [created, built] = ran.mock.calls as [string, string[]][];
    expect(created?.[1].join(" ")).toMatch(/^create --name enerthya --node enerthya /);
    expect(built?.[1].join(" ")).toMatch(/--builder enerthya --load/);
  });

  it("builds again when a value changes", async () => {
    await run({ API_KEY: "one" });
    await run({ API_KEY: "two" });
    const hash = (call: number) =>
      (ran.mock.calls[call] as [string, string[]])[1].find((arg) =>
        arg.startsWith("secrets-hash="),
      );
    expect(hash(0)).not.toBe(hash(1));
  });

  it("ends a failure with the last lines of the build", async () => {
    build.lines = Array.from({ length: 40 }, (_, index) => `line ${index}`);
    build.result = { exitCode: 1 };
    const failure = String(await run().catch((error: Error) => error));
    expect(failure).toContain("line 39");
    expect(failure).not.toContain("line 10\n");
  });

  it("uses the version the release image installs", async () => {
    const dockerfile = await readFile(
      new URL("../../../docker/Dockerfile", import.meta.url),
      "utf8",
    );
    expect(dockerfile).toContain(`fetch railpack v${RAILPACK_VERSION} `);
  });
});
