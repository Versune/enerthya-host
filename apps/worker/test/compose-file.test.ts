import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findComposeFile, readComposeStack } from "../src/compose";

const dirs: string[] = [];

async function checkout(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "enerthya-compose-test-"));
  dirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), content);
  }
  return dir;
}

const stack = `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
`;

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("the compose file at the repository root", () => {
  it("prefers docker-compose.yml, then compose.yaml, then docker-compose.yaml", async () => {
    const all = await checkout({
      "docker-compose.yml": stack,
      "compose.yaml": stack,
      "docker-compose.yaml": stack,
    });
    expect(await findComposeFile(all)).toBe(join(all, "docker-compose.yml"));

    const yamlFirst = await checkout({ "compose.yaml": stack, "docker-compose.yaml": stack });
    expect(await findComposeFile(yamlFirst)).toBe(join(yamlFirst, "compose.yaml"));

    const legacy = await checkout({ "docker-compose.yaml": stack });
    expect(await findComposeFile(legacy)).toBe(join(legacy, "docker-compose.yaml"));
  });

  it("names the file when none of the three exists", async () => {
    const empty = await checkout({ "README.md": "nothing to deploy" });
    expect(await findComposeFile(empty)).toBeNull();
    await expect(readComposeStack(empty)).rejects.toThrow(/No compose file was found/);
  });

  it("reads a multi-service stack and names its entry service", async () => {
    const single = await checkout({ "compose.yaml": stack });
    const parsed = await readComposeStack(single);
    expect(parsed.stack.services.map((service) => service.name)).toEqual(["web"]);

    const multi = await checkout({
      "compose.yaml": `
services:
  web:
    image: nginx:1.29-alpine
    ports: ["8080:80"]
    depends_on: [cache]
  cache:
    image: redis:7-alpine
`,
    });
    const { stack: read, file } = await readComposeStack(multi);
    expect(file).toBe(join(multi, "compose.yaml"));
    expect(read.services.map((service) => service.name)).toEqual(["web", "cache"]);
    expect(read.entry).toBe("web");
    expect(read.services[0]?.dependsOn).toEqual([{ service: "cache", healthy: false }]);
  });
});
