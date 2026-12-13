import { mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { connect as netConnect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server as SshServer } from "ssh2";
import { afterEach, describe, expect, it } from "vitest";
import { generateDeployKey } from "../src/deploy-key";
import { hostKeyFingerprint } from "../src/ssh";
import {
  closeTransports,
  connectServerRuntime,
  openHealthcheckTunnel,
  type ServerTarget,
} from "../src/transport";

/**
 * The transport is exercised against real SSH: an `ssh2.Server` on this
 * machine, a fake Docker API on a unix socket, and the real ssh2 client and
 * dockerode the worker uses. Nothing here stubs the protocol.
 */

/** ssh2 sometimes generates a key it cannot read; see `generateDeployKey`. */
function keyPair(): { private: string; public: string } {
  const key = generateDeployKey();
  return { private: key.privateKey, public: key.publicKey };
}

const hostKeys = keyPair();
const clientKeys = keyPair();

type FakeDocker = {
  socketPath: string;
  server: HttpServer;
  requests: string[];
};

async function startFakeDocker(dir: string): Promise<FakeDocker> {
  const socketPath = join(dir, "docker.sock");
  const requests: string[] = [];
  const server = createHttpServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    if (request.url === "/_ping") {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("OK");
      return;
    }
    if (request.url?.startsWith("/containers/json")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end("[]");
      return;
    }
    if (request.url === "/containers/slow/json") {
      // A daemon busy with a build step says nothing for a while.
      setTimeout(() => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end('{"Id":"slow"}');
      }, 700);
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end('{"message":"not found"}');
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => resolve());
  });
  return { socketPath, server, requests };
}

type FakeSsh = {
  server: SshServer;
  port: number;
  /** Socket paths a `direct-streamlocal@openssh.com` channel asked for. */
  streamLocal: string[];
  /** Destinations a `direct-tcpip` channel asked for. */
  tcpip: string[];
  /** Commands run through a session channel. */
  commands: string[];
  connections: number;
};

async function startFakeSsh(
  dockerSocket: string,
  options: { streamLocal?: boolean; forwarding?: boolean; hostKey?: string } = {},
): Promise<FakeSsh> {
  const state: FakeSsh = {
    server: null as unknown as SshServer,
    port: 0,
    streamLocal: [],
    tcpip: [],
    commands: [],
    connections: 0,
  };

  const server = new (await import("ssh2")).Server(
    { hostKeys: [options.hostKey ?? hostKeys.private] },
    (client) => {
      state.connections += 1;
      client.on("error", () => undefined);
      client.on("authentication", (context) => {
        if (context.method === "publickey") context.accept();
        else context.reject();
      });
      client.on("ready", () => {
        client.on("session", (acceptSession) => {
          const session = acceptSession();
          session.on("exec", (acceptExec, _reject, info) => {
            state.commands.push(info.command);
            if (!info.command.includes("dial-stdio")) return;
            const stream = acceptExec();
            const socket = netConnect(dockerSocket);
            socket.on("error", () => stream.exit(1));
            socket.pipe(stream).pipe(socket);
            socket.on("close", () => stream.exit(0));
          });
        });
      });
      if (options.streamLocal !== false) {
        client.on("openssh.streamlocal", (accept, _reject, info: { socketPath: string }) => {
          state.streamLocal.push(info.socketPath);
          const stream = accept();
          const socket = netConnect(dockerSocket);
          socket.on("error", () => stream.exit(1));
          socket.pipe(stream).pipe(socket);
          socket.on("close", () => stream.exit(0));
        });
      }
      // `direct-tcpip` is what openTunnel uses; OpenSSH allows it by default.
      // Without a listener ssh2 refuses it as prohibited, which is what OpenSSH
      // answers with `AllowTcpForwarding no`.
      if (options.forwarding === false) return;
      client.on("tcpip", (accept, _reject, info: { destIP: string; destPort: number }) => {
        state.tcpip.push(`${info.destIP}:${info.destPort}`);
        const stream = accept();
        const socket = netConnect(info.destPort, info.destIP);
        socket.on("error", () => stream.exit(1));
        socket.pipe(stream).pipe(socket);
        socket.on("close", () => stream.exit(0));
      });
    },
  );
  server.on("error", () => undefined);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("The fake sshd did not bind a port.");
  state.server = server;
  state.port = address.port;
  return state;
}

function publicBlob(publicKey: string): Buffer {
  const base64 = publicKey.split(" ")[1];
  if (!base64) throw new Error("The generated key has no blob.");
  return Buffer.from(base64, "base64");
}

function targetFor(ssh: FakeSsh, socketPath: string, expectedHostKey: string | null): ServerTarget {
  return {
    id: `srv_${ssh.port}`,
    host: "127.0.0.1",
    port: ssh.port,
    username: "root",
    privateKey: clientKeys.private,
    expectedHostKey,
    socketPath,
    runtime: "docker",
  };
}

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  await closeTransports();
  while (cleanups.length > 0) {
    await cleanups
      .pop()?.()
      .catch(() => undefined);
  }
});

async function fixture(options: { streamLocal?: boolean; forwarding?: boolean } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "enerthya-transport-"));
  const docker = await startFakeDocker(dir);
  const ssh = await startFakeSsh(docker.socketPath, options);
  cleanups.push(
    () => new Promise((resolve) => docker.server.close(resolve)),
    () => new Promise((resolve) => ssh.server.close(resolve)),
    () => rm(dir, { recursive: true, force: true }),
  );
  const expected = hostKeyFingerprint(publicBlob(hostKeys.public));
  return { dir, docker, ssh, expected };
}

describe("the SSH transport", () => {
  it("pings the remote daemon through direct-streamlocal and reuses one connection", async () => {
    const { docker, ssh, expected } = await fixture();
    const target = targetFor(ssh, docker.socketPath, expected);

    const first = await connectServerRuntime(target);
    expect(first?.kind).toBe("docker");
    expect(first?.address).toBe(`ssh://root@127.0.0.1:${ssh.port}`);

    // A second call answers from the same SSH connection: one handshake, one
    // `direct-streamlocal` channel per API request.
    const second = await connectServerRuntime(target);
    await second?.client.listContainers({ all: true });

    expect(ssh.connections).toBe(1);
    expect(ssh.streamLocal.length).toBeGreaterThanOrEqual(2);
    expect(ssh.streamLocal.every((path) => path === docker.socketPath)).toBe(true);
    expect(docker.requests).toContain("GET /_ping");
    expect(docker.requests.some((line) => line.startsWith("GET /containers/json"))).toBe(true);
  });

  it("refuses a host key that does not match the pinned fingerprint", async () => {
    const { docker, ssh } = await fixture();
    const otherKeys = keyPair();
    const target = targetFor(
      ssh,
      docker.socketPath,
      hostKeyFingerprint(publicBlob(otherKeys.public)),
    );

    await expect(connectServerRuntime(target)).rejects.toThrow(/Host key changed/);
    // A refusal is not cached: the connection was never opened.
    expect(ssh.streamLocal).toEqual([]);
  });

  it("reaches a service on the remote loopback through a tunnel", async () => {
    const { docker, ssh, expected } = await fixture();
    const app = createHttpServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("healthy");
    });
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", () => resolve()));
    cleanups.push(() => new Promise((resolve) => app.close(resolve)));
    const address = app.address();
    if (!address || typeof address === "string") throw new Error("The app did not bind a port.");

    const target = targetFor(ssh, docker.socketPath, expected);
    await connectServerRuntime(target);

    const tunnel = await openHealthcheckTunnel(target, address.port);
    try {
      const response = await fetch(`${tunnel.url}/`);
      expect(response.status).toBe(200);
      await expect(response.text()).resolves.toBe("healthy");
      // The tunnel is local; the port it forwards to is the remote loopback's.
      expect(tunnel.url.startsWith("http://127.0.0.1:")).toBe(true);
      expect(ssh.tcpip).toContain(`127.0.0.1:${address.port}`);
    } finally {
      await tunnel.close();
    }
  });

  it("says at once that the SSH server refuses to forward, before polling anything", async () => {
    const { docker, ssh, expected } = await fixture({ forwarding: false });
    const target = targetFor(ssh, docker.socketPath, expected);
    await connectServerRuntime(target);
    await expect(openHealthcheckTunnel(target, 8080)).rejects.toThrow(/AllowTcpForwarding yes/);
  });

  it("gives a deadline to the first answer only, not to a request that takes long", async () => {
    const { docker, ssh, expected } = await fixture();
    const runtime = await connectServerRuntime(targetFor(ssh, docker.socketPath, expected), {
      timeoutMs: 250,
    });
    await expect(runtime?.client.getContainer("slow").inspect()).resolves.toEqual({ Id: "slow" });
  });

  it("falls back to docker system dial-stdio when the server refuses streamlocal", async () => {
    const { docker, ssh, expected } = await fixture({ streamLocal: false });
    const target = targetFor(ssh, docker.socketPath, expected);

    const runtime = await connectServerRuntime(target);
    expect(runtime?.kind).toBe("docker");
    expect(ssh.streamLocal).toEqual([]);
    expect(ssh.commands).toContain("docker system dial-stdio");
    expect(docker.requests).toContain("GET /_ping");
  });

  it("keeps the local path: no server means the same connectRuntime as before", async () => {
    const dir = await mkdtemp(join(tmpdir(), "enerthya-local-"));
    const docker = await startFakeDocker(dir);
    cleanups.push(
      () => new Promise((resolve) => docker.server.close(resolve)),
      () => rm(dir, { recursive: true, force: true }),
    );

    const runtime = await connectServerRuntime(null, {
      env: { DOCKER_HOST: `unix://${docker.socketPath}` },
    });
    expect(runtime?.address).toBe(docker.socketPath);
    expect(runtime?.kind).toBe("docker");
    expect(docker.requests).toContain("GET /_ping");

    // And the local row is treated exactly like no server at all.
    const local = await connectServerRuntime(
      {
        id: "srv_local",
        host: "127.0.0.1",
        port: 22,
        username: "root",
        privateKey: "",
        expectedHostKey: null,
        socketPath: docker.socketPath,
        runtime: "docker",
        isLocal: true,
      },
      { env: { DOCKER_HOST: `unix://${docker.socketPath}` } },
    );
    expect(local?.address).toBe(docker.socketPath);
  });

  it("refuses a server without a recorded socket instead of guessing one", async () => {
    const { ssh } = await fixture();
    const target = targetFor(ssh, "", null);
    target.socketPath = null;

    await expect(connectServerRuntime(target)).rejects.toThrow(/has no recorded daemon socket/);
  });
});
