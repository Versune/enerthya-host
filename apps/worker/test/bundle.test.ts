import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { generateDeployKey } from "@enerthya/core/deploy-key";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { bundleOptions } from "../scripts/bundle-options.mjs";

/**
 * The release runs the worker as one file with no node_modules beside it. A
 * package that is missing or replaced there works in development and in every
 * other test, so this runs a bundle the way the release does.
 */
const LOOPBACK = `
import { Client, Server } from "ssh2";
const [, , key] = process.argv;
const server = new Server({ hostKeys: [key] }, (peer) => {
  peer.on("authentication", (context) => context.accept());
  peer.on("session", (accept) => accept().on("exec", (acceptExec, _reject, info) => {
    const stream = acceptExec();
    stream.write("ran " + info.command);
    stream.exit(0);
    stream.end();
  }));
});
server.listen(0, "127.0.0.1", () => {
  const client = new Client();
  client.on("ready", () => client.exec("docker version", (error, stream) => {
    if (error) throw error;
    stream.on("data", (data) => process.stdout.write(data));
    stream.on("close", () => { client.end(); server.close(); });
  }));
  client.connect({ host: "127.0.0.1", port: server.address().port, username: "root", privateKey: key });
});
`;

describe("the worker bundle", () => {
  it("opens an SSH connection without node_modules", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-bundle-"));
    try {
      const outfile = join(dir, "loopback.cjs");
      const result = await build({
        ...bundleOptions,
        stdin: {
          contents: LOOPBACK,
          resolveDir: join(import.meta.dirname, "../../../packages/core"),
        },
        outfile,
        write: false,
      });
      await writeFile(outfile, result.outputFiles?.[0]?.text ?? "");
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [outfile, generateDeployKey().privateKey],
        { cwd: dir, env: {}, timeout: 20_000 },
      );
      expect(stdout).toBe("ran docker version");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
