#!/usr/bin/env node
/**
 * Serves the fixture projects as git repositories the worker can clone.
 *
 * The worker only accepts http(s) and ssh URLs, so a `file://` checkout is not
 * an option. This starts at run time, commits each committed fixture to a bare
 * repository and answers the two smart-HTTP routes `git clone --depth 1` uses.
 * Playwright starts it as a webServer (see playwright.installer.config.ts).
 *
 *   COMPOSE_FIXTURE_PORT  port to bind (default 8931)
 *   COMPOSE_FIXTURE_URL   printed by the caller; the spec defaults to the same
 */
import { execFile, spawn } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, "../fixtures");
const repositories = ["compose-stack", "node-app"];
const port = Number(process.env.COMPOSE_FIXTURE_PORT ?? 8931);
const root = await mkdtemp(join(tmpdir(), "enerthya-compose-fixture-"));

async function git(args, cwd) {
  const { stdout } = await execFileAsync("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

async function prepareRepository(repoName) {
  const work = join(root, `${repoName}-work`);
  await cp(join(fixtures, repoName), work, { recursive: true });
  await git(["init", "-q", "-b", "main"], work);
  await git(["config", "user.name", "Enerthya CI"], work);
  await git(["config", "user.email", "ci@enerthya.invalid"], work);
  await git(["add", "-A"], work);
  await git(["commit", "-q", "-m", `Fixture ${repoName}`], work);
  const bare = join(root, `${repoName}.git`);
  await git(["clone", "-q", "--bare", work, bare]);
  return bare;
}

/** `# service=git-upload-pack\n` as a pkt-line, then a flush packet. */
function serviceHeader(service) {
  const payload = `# service=${service}\n`;
  return Buffer.concat([
    Buffer.from(`${(payload.length + 4).toString(16).padStart(4, "0")}${payload}`),
    Buffer.from("0000"),
  ]);
}

for (const name of repositories) await prepareRepository(name);

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
  if (url.pathname === "/health") {
    response.writeHead(200, { "content-type": "text/plain" }).end("ok");
    return;
  }

  const match = /^\/([A-Za-z0-9._-]+)\.git\/(info\/refs|git-upload-pack)$/.exec(url.pathname);
  if (!match) {
    response.writeHead(404).end("not found");
    return;
  }
  // The fixtures, and nothing else on this loopback server.
  if (!repositories.includes(match[1])) {
    response.writeHead(404).end("not found");
    return;
  }
  const repo = join(root, `${match[1]}.git`);

  // Protocol v2 is negotiated through a header; pass it to upload-pack, which
  // otherwise advertises v0 and still supports the shallow clone the worker asks for.
  const protocol = request.headers["git-protocol"];

  if (match[2] === "info/refs") {
    if (request.method !== "GET" || url.searchParams.get("service") !== "git-upload-pack") {
      response.writeHead(403).end("smart HTTP only");
      return;
    }
    const chunks = [];
    const child = spawn("git", ["upload-pack", "--stateless-rpc", "--advertise-refs", repo], {
      env: { ...process.env, GIT_PROTOCOL: typeof protocol === "string" ? protocol : "" },
    });
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => process.stderr.write(`upload-pack: ${chunk}`));
    child.on("error", () => response.writeHead(500).end("git failed"));
    child.on("close", (code) => {
      if (code !== 0) {
        response.writeHead(500).end("git failed");
        return;
      }
      response.writeHead(200, {
        "content-type": "application/x-git-upload-pack-advertisement",
        "cache-control": "no-cache",
      });
      response.end(Buffer.concat([serviceHeader("git-upload-pack"), ...chunks]));
    });
    return;
  }

  if (request.method !== "POST") {
    response.writeHead(403).end("smart HTTP only");
    return;
  }
  response.writeHead(200, {
    "content-type": "application/x-git-upload-pack-result",
    "cache-control": "no-cache",
  });
  const child = spawn("git", ["upload-pack", "--stateless-rpc", repo], {
    env: { ...process.env, GIT_PROTOCOL: typeof protocol === "string" ? protocol : "" },
  });
  child.stderr.on("data", (chunk) => process.stderr.write(`upload-pack: ${chunk}`));
  child.on("error", () => response.destroy());
  child.on("close", () => process.stdout.write("served git-upload-pack\n"));
  request.pipe(child.stdin);
  child.stdout.pipe(response);
});

server.listen(port, "127.0.0.1", () => {
  process.stdout.write(`fixtures at http://127.0.0.1:${port}/{${repositories}}.git\n`);
});

async function stop() {
  server.close();
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
  process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
