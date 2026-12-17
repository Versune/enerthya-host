import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { configFile, normalizeUrl, readConnection, writeConnection } from "../src/config";
import { CliError } from "../src/errors";

const baseEnv = (home: string): NodeJS.ProcessEnv => ({
  HOME: home,
  XDG_CONFIG_HOME: join(home, "config"),
});

describe("normalizeUrl", () => {
  it("trims and drops trailing slashes", () => {
    expect(normalizeUrl("  https://panel.example.com/  ")).toBe("https://panel.example.com");
    expect(normalizeUrl("http://127.0.0.1:8420//")).toBe("http://127.0.0.1:8420");
  });

  it("keeps a path prefix", () => {
    expect(normalizeUrl("https://example.com/panel/")).toBe("https://example.com/panel");
  });

  it("refuses a URL without an http(s) scheme, with query or hash, or unparsable", () => {
    expect(() => normalizeUrl("panel.example.com")).toThrow(CliError);
    expect(() => normalizeUrl("ftp://example.com")).toThrow(CliError);
    expect(() => normalizeUrl("https://example.com/?a=1")).toThrow(CliError);
    expect(() => normalizeUrl("not a url")).toThrow(CliError);
  });
});

describe("connection config", () => {
  it("writes a 0600 file in a 0700 directory and reads it back normalized", async () => {
    const home = await mkdtemp(join(tmpdir(), "enerthya-cli-"));
    const env = baseEnv(home);
    const path = await writeConnection(
      { url: "http://127.0.0.1:8420/", key: " enerthya_abc \n" },
      env,
    );
    expect(path).toBe(configFile(env));
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
      url: "http://127.0.0.1:8420",
      key: "enerthya_abc",
    });
    await expect(readConnection(env)).resolves.toEqual({
      url: "http://127.0.0.1:8420",
      key: "enerthya_abc",
    });
  });

  it("lets both environment variables win over the file", async () => {
    const home = await mkdtemp(join(tmpdir(), "enerthya-cli-"));
    await writeConnection({ url: "http://a", key: "enerthya_file" }, baseEnv(home));
    await expect(
      readConnection({
        ...baseEnv(home),
        ENERTHYA_URL: "http://b/",
        ENERTHYA_KEY: " enerthya_env ",
      }),
    ).resolves.toEqual({ url: "http://b", key: "enerthya_env" });
  });

  it("refuses a half-set environment", async () => {
    await expect(readConnection({ HOME: "/tmp", ENERTHYA_URL: "http://b" })).rejects.toThrow(
      /both ENERTHYA_URL and ENERTHYA_KEY/,
    );
  });

  it("asks to connect when nothing is saved", async () => {
    const home = await mkdtemp(join(tmpdir(), "enerthya-cli-"));
    await expect(readConnection(baseEnv(home))).rejects.toMatchObject({
      message: "Not connected to a panel.",
      hint: "Run: enerthya-host connect <url> <key>",
    });
  });
});
