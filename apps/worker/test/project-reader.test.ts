import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import tar from "tar-fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const created = vi.fn();
const removed = vi.fn();
const state = { answer: Buffer.alloc(0), received: "", exitCode: 0 };

vi.mock("@enerthya/core/runtime", () => ({
  missingRuntimeMessage: () => "No container runtime answered.",
  readContainerOutput: async () => ["printed"],
  stopAndRemove: async (_client: unknown, id: string) => removed(id),
  connectRuntime: async () => ({
    client: {
      createContainer: async (options: unknown) => {
        created(options);
        return {
          id: "reader",
          start: async () => undefined,
          wait: async () => ({ StatusCode: state.exitCode }),
          putArchive: async (archive: Readable) => {
            const directory = await mkdtemp(join(tmpdir(), "enerthya-received-"));
            await pipeline(archive, tar.extract(directory));
            state.received = directory;
          },
          getArchive: async () => Readable.from([state.answer]),
        };
      },
    },
  }),
}));

const { readProject, withPort } = await import("../src/project-reader");

/** One tar entry, so that the answer can hold what `tar-fs` would not pack. */
function entry(name: string, type: "0" | "2" | "5", body = "", link = ""): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write("0000644\0", 100);
  header.write("0000000\0", 108);
  header.write("0000000\0", 116);
  header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
  header.write("00000000000\0", 136);
  header.write("        ", 148);
  header.write(type, 156);
  header.write(link, 157);
  header.write("ustar\0", 257);
  header.write("00", 263);
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  const padding = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([header, Buffer.from(body), padding]);
}
const END = Buffer.alloc(1024);

describe("readProject", () => {
  let repository = "";
  beforeEach(async () => {
    repository = await mkdtemp(join(tmpdir(), "enerthya-repo-"));
    await writeFile(join(repository, "package.json"), "{}");
    vi.stubEnv("ENERTHYA_VERSION", "v9.9.9");
    vi.stubEnv("ENCRYPTION_KEY", "the install's key");
    created.mockReset();
    removed.mockReset();
    state.exitCode = 0;
    state.answer = Buffer.concat([entry("output/plan.json", "0", "{}"), END]);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(repository, { recursive: true, force: true });
  });
  const read = (variables: Record<string, string> = {}, internet = false) =>
    readProject(
      { id: "dep-1", checkoutDir: repository, script: 'tool "$@"', variables, internet },
      async ({ outputDir, exitCode }) => ({
        exitCode,
        files: await readdir(outputDir, { recursive: true }),
        plan: await readFile(join(outputDir, "plan.json"), "utf8").catch(() => null),
      }),
    );

  it("gives the container nothing of this machine", async () => {
    await read({ API_KEY: "s3cret" });
    const options = created.mock.calls[0]?.[0];
    expect(options).toMatchObject({
      Image: "enerthya-host:v9.9.9",
      User: "65534:65534",
      Env: ["API_KEY=s3cret", "HOME=/tmp"],
      HostConfig: {
        NetworkMode: "none",
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges"],
        Memory: 1024 ** 3,
      },
    });
    expect(options.HostConfig).not.toHaveProperty("Binds");
    expect(options.HostConfig).not.toHaveProperty("Mounts");
    expect(JSON.stringify(options)).not.toContain("the install's key");
    expect(await readdir(join(state.received, "project"))).toEqual(["package.json"]);
  });

  it("names a variable in the arguments and keeps its value out of them", async () => {
    await read({ API_KEY: "s3cret", PATH: "/mine", HOME: "/mine" });
    const options = created.mock.calls[0]?.[0];
    expect(options.Cmd).toEqual(["--env", "API_KEY"]);
    expect(options.Env.join()).not.toContain("/mine");
  });

  it("opens the network only when it is asked to", async () => {
    await read({}, true);
    expect(created.mock.calls[0]?.[0].HostConfig.NetworkMode).toBe("bridge");
  });

  it("takes plain files back and nothing that could lead out of the directory", async () => {
    state.answer = Buffer.concat([
      entry("output/", "5"),
      entry("output/plan.json", "0", "{}"),
      entry("output/link", "2", "", "/etc/passwd"),
      entry("output/folder", "2", "", "/etc"),
      END,
    ]);
    expect((await read()).files).toEqual(["plan.json"]);
  });

  it("refuses an answer larger than any plan", async () => {
    state.answer = Buffer.concat([entry("output/plan.json", "0", "x".repeat(6 << 20)), END]);
    await expect(read()).rejects.toThrow(/too large/);
  });

  it("passes the exit code on, and removes the container whatever happened", async () => {
    state.exitCode = 75;
    expect((await read()).exitCode).toBe(75);
    state.answer = Buffer.from("not an archive");
    await read().catch(() => undefined);
    expect(removed.mock.calls).toEqual([["reader"], ["reader"]]);
  });

  it("says why a development worker cannot do it", async () => {
    vi.stubEnv("ENERTHYA_VERSION", "");
    await expect(read()).rejects.toThrow(/release image/);
    expect(created).not.toHaveBeenCalled();
  });
});

describe("withPort", () => {
  it("tells the application its port unless its own variables already do", () => {
    expect(withPort(["A=1"], 8080)).toEqual(["A=1", "PORT=8080"]);
    expect(withPort(["PORT=3000"], 8080)).toEqual(["PORT=3000"]);
  });
});
