import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/proxy-server", () => ({ publishAllRoutes: async () => true }));
const { cloneRepository } = await import("../src/deploy");

describe("cloneRepository", () => {
  const directories: string[] = [];
  const temporary = async () => {
    const directory = await mkdtemp(join(tmpdir(), "enerthya-clone-"));
    directories.push(directory);
    return directory;
  };
  afterEach(async () => {
    for (const directory of directories.splice(0)) await rm(directory, { recursive: true });
  });

  it("returns the commit and leaves no history for an image to carry", async () => {
    const source = await temporary();
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: source, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    await writeFile(join(source, "index.html"), "hello");
    await writeFile(join(source, ".gitignore"), "dist");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "first");

    const checkout = join(await temporary(), "app");
    const commit = await cloneRepository(`file://${source}`, "main", checkout);
    expect(commit).toBe(git("rev-parse", "HEAD"));
    expect((await readdir(checkout)).sort()).toEqual([".gitignore", "index.html"]);
  });
});
