import { mkdtemp, rm } from "node:fs/promises";
import { Agent } from "node:http";
import { createServer, type Server as NetServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import Docker from "dockerode";
import { Client, type ClientChannel } from "ssh2";
import { connectRuntime, type RuntimeConnection, type RuntimeKind } from "./runtime";
import { checkHostKey, probeForwarding } from "./ssh";

/**
 * The worker's second transport: the Docker API of a remote host, reached
 * through one long-lived SSH connection per server.
 *
 * The shape the deploy engine sees does not change — a `RuntimeConnection` is
 * still a dockerode client, an address and a kind — so `buildImage`,
 * `createAndStart`, `waitForContainerHealthy` and the rest keep working. What
 * changes is where the socket is: every API request is one
 * `direct-streamlocal@openssh.com` channel to the host's daemon socket, and
 * every HTTP connection through the tunnel is one `direct-tcpip` channel, all
 * multiplexed on the same SSH connection.
 *
 * The key is decrypted by the caller for each use and never written anywhere.
 * The host key is verified against the pinned fingerprint on every connect:
 * a changed key is a refusal, never trust-on-first-use.
 */

export type ServerTarget = {
  id: string;
  /** Used in messages only; the address never carries the key. */
  host: string;
  port: number;
  username: string;
  /** Already decrypted by the caller. */
  privateKey: string;
  /** Pinned by the probe; a different key is refused. */
  expectedHostKey: string | null;
  /** Recorded by the probe, so a deploy does not guess between sockets. */
  socketPath: string | null;
  runtime: string | null;
  isLocal?: boolean;
};

/** A local `http.Server` whose connections are SSH channels to `host:port`. */
export type Tunnel = {
  url: string;
  port: number;
  close: () => Promise<void>;
};

const DEFAULT_TIMEOUT_MS = 30_000;
/** Close an SSH connection no deploy has used for this long. */
const IDLE_CLOSE_MS = 5 * 60_000;

type Transport = {
  client: Client;
  agent: Agent;
  /** The address this client was opened to; a changed row is not reused. */
  key: string;
  idle: NodeJS.Timeout | null;
  /** Channels open on this connection, so a busy one is never closed as idle. */
  channels: { active: number; touch: () => void };
  /** Set when the connection is being ended; a late channel close is ignored. */
  closed: boolean;
};

/** Pending and open connections, keyed by server id. */
const transports = new Map<string, Promise<Transport>>();

function addressKey(target: ServerTarget): string {
  return `${target.username}@${target.host}:${target.port}`;
}

function timeoutValue(timeoutMs: number | undefined): number {
  return timeoutMs && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
}

/**
 * Opens the SSH connection the cache holds. `readyTimeout` bounds the
 * handshake, the keepalives notice a dead link while it is idle, and the host
 * verifier is the pinned fingerprint — the same `checkHostKey` the probe uses.
 */
export function openSshConnection(
  target: ServerTarget,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Client> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let settled = false;
    let fingerprint = "";
    let refused = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      client.end();
      reject(
        refused
          ? new Error(
              `Host key changed. Expected ${target.expectedHostKey}, got ${fingerprint}. The deployment was not attempted.`,
            )
          : error,
      );
    };

    client.on("error", fail);
    client.on("close", () => {
      if (!settled) fail(new Error("The SSH connection closed before it was ready."));
      // A connection that dies after the handshake is evicted, so the next
      // call opens a new one and verifies the host key again.
      dropTransport(target.id, client);
    });

    client.on("ready", () => {
      if (settled) return;
      settled = true;
      resolve(client);
    });

    client.connect({
      host: target.host,
      port: target.port,
      username: target.username,
      privateKey: target.privateKey,
      readyTimeout: timeoutMs,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 3,
      hostVerifier: (key: Buffer) => {
        const check = checkHostKey(key, target.expectedHostKey);
        fingerprint = check.fingerprint;
        refused = !check.ok;
        return check.ok;
      },
    });
  });
}

function clearIdle(transport: Transport): void {
  if (transport.idle) clearTimeout(transport.idle);
  transport.idle = null;
}

function dropTransport(serverId: string, client?: Client): void {
  const entry = transports.get(serverId);
  if (!entry) return;
  // Only evict the connection that died, not a newer one opened since.
  void entry
    .then((transport) => {
      if (client && transport.client !== client) return;
      clearIdle(transport);
      transport.client.end();
      transports.delete(serverId);
    })
    .catch(() => undefined);
}

/**
 * dockerode's transport stores `opts.agent` and sets it on every request, so
 * the whole client is the agent. Each request gets its own SSH channel on the
 * connection the cache holds — one handshake per server, not per call.
 */
class DaemonAgent extends Agent {
  constructor(
    private readonly transport: () => Promise<Client>,
    private readonly socketPath: string,
    private readonly channels: { active: number; touch: () => void },
  ) {
    super({ keepAlive: false });
  }

  override createConnection(
    _options: unknown,
    callback?: (err: Error | null, stream: Duplex) => void,
  ): Duplex | null | undefined {
    const done = callback ?? (() => undefined);
    this.transport()
      .then((client) => openDaemonChannel(client, this.socketPath))
      .then((channel) => {
        const socket = asHttpSocket(channel);
        // A build or a pull keeps one request open for minutes; the idle
        // timer must see that and leave the connection alone.
        this.channels.active += 1;
        this.channels.touch();
        socket.once("close", () => {
          this.channels.active = Math.max(0, this.channels.active - 1);
          this.channels.touch();
        });
        done(null, socket);
      })
      .catch((error: Error) => done(error, null as unknown as Duplex));
    return undefined;
  }
}

/**
 * An ssh2 channel is a Duplex but not a `net.Socket`; Node's HTTP client
 * expects a few socket methods on whatever the agent hands it.
 */
function asHttpSocket(channel: ClientChannel): Duplex {
  const socket = channel as ClientChannel & {
    setNoDelay?: (noDelay?: boolean) => void;
    setKeepAlive?: (enable?: boolean, initialDelay?: number) => void;
    setTimeout?: (timeout: number, callback?: () => void) => void;
    ref?: () => void;
    unref?: () => void;
  };
  if (!socket.setNoDelay) socket.setNoDelay = () => undefined;
  if (!socket.setKeepAlive) socket.setKeepAlive = () => undefined;
  if (!socket.ref) socket.ref = () => undefined;
  if (!socket.unref) socket.unref = () => undefined;
  if (!socket.setTimeout) {
    socket.setTimeout = (timeout: number, callback?: () => void) => {
      if (callback) channel.once("timeout", callback);
      const timer = setTimeout(() => channel.emit("timeout"), timeout);
      timer.unref();
      channel.once("close", () => clearTimeout(timer));
    };
  }
  return channel as unknown as Duplex;
}

/**
 * One channel to the daemon socket. `direct-streamlocal@openssh.com` is what
 * OpenSSH and ssh2 both implement; a server that refuses it (a hardened
 * sshd, an old dropbear) gets the Docker CLI's own fallback,
 * `docker system dial-stdio`, over a session channel.
 */
export async function openDaemonChannel(
  client: Client,
  socketPath: string,
): Promise<ClientChannel> {
  let streamLocalError: Error | null = null;
  try {
    return await new Promise<ClientChannel>((resolve, reject) => {
      client.openssh_forwardOutStreamLocal(socketPath, (error, stream) => {
        if (error) reject(error);
        else resolve(stream);
      });
    });
  } catch (error) {
    streamLocalError = error instanceof Error ? error : new Error(String(error));
  }

  try {
    return await new Promise<ClientChannel>((resolve, reject) => {
      client.exec("docker system dial-stdio", (error, stream) => {
        if (error) reject(error);
        else resolve(stream);
      });
    });
  } catch (error) {
    const fallback = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not open the daemon socket ${socketPath}: ${streamLocalError.message}. The docker system dial-stdio fallback failed too: ${fallback}`,
    );
  }
}

async function getTransport(target: ServerTarget, timeoutMs?: number): Promise<Transport> {
  const existing = transports.get(target.id);
  if (existing) {
    const transport = await existing.catch(() => null);
    // A connection to a host and port the row no longer names is not reused.
    if (transport && transport.key === addressKey(target)) {
      transport.channels.touch();
      return transport;
    }
    if (transport) await closeTransport(target.id, transport);
  }

  const pending = (async (): Promise<Transport> => {
    const client = await openSshConnection(target, timeoutValue(timeoutMs));
    const channels = { active: 0, touch: () => undefined };
    const transport: Transport = {
      client,
      agent: new DaemonAgent(async () => client, target.socketPath ?? "", channels),
      key: addressKey(target),
      idle: null,
      channels,
      closed: false,
    };
    // Every channel opens and closes through `channels.touch`, so the idle
    // window restarts with the last request rather than the last connect.
    channels.touch = () => {
      if (transport.closed) return;
      clearIdle(transport);
      transport.idle = idleTimer(target.id, transport);
    };
    channels.touch();
    return transport;
  })();

  transports.set(target.id, pending);
  try {
    return await pending;
  } catch (error) {
    // A failed authentication is never cached: the next call tries again.
    transports.delete(target.id);
    throw error;
  }
}

function idleTimer(serverId: string, transport: Transport): NodeJS.Timeout {
  const timer = setTimeout(() => {
    // A request still in flight (a build, a pull) owns the connection.
    if (transport.channels.active > 0) {
      transport.idle = idleTimer(serverId, transport);
      return;
    }
    void closeTransport(serverId, transport);
  }, IDLE_CLOSE_MS);
  timer.unref();
  return timer;
}

async function closeTransport(serverId: string, transport: Transport): Promise<void> {
  transport.closed = true;
  clearIdle(transport);
  const current = transports.get(serverId);
  if (current) {
    const entry = await current.catch(() => null);
    if (entry === transport) transports.delete(serverId);
  }
  try {
    transport.client.end();
  } catch {
    // Already closed.
  }
}

/** Evicts the cached connection; the next call reconnects and re-verifies. */
export async function closeServerRuntime(serverId: string): Promise<void> {
  const entry = transports.get(serverId);
  if (!entry) return;
  transports.delete(serverId);
  const transport = await entry.catch(() => null);
  if (!transport) return;
  transport.closed = true;
  clearIdle(transport);
  try {
    transport.client.end();
  } catch {
    // Already closed.
  }
}

/** Closes every cached connection; used on shutdown and by the tests. */
export async function closeTransports(): Promise<void> {
  const ids = [...transports.keys()];
  await Promise.all(ids.map((id) => closeServerRuntime(id)));
}

function nodeRefusal(target: ServerTarget): string | null {
  if (!target.privateKey) {
    return `The server ${target.host} has no private key stored, so it cannot be reached. Remove it and add it again with the key.`;
  }
  if (!target.socketPath) {
    return `The server ${target.host} has no recorded daemon socket. Test it on the Servers page: the probe records the socket a deploy uses.`;
  }
  if (target.runtime === "podman") {
    return `The server ${target.host} runs Podman. Remote Podman is not supported yet; only Docker on Linux is.`;
  }
  return null;
}

/**
 * The one entry point the deploy engine uses. No server, or the local row,
 * calls the existing `connectRuntime` untouched — the local socket fallbacks
 * and `DOCKER_HOST` behave exactly as before.
 */
export async function connectServerRuntime(
  target: ServerTarget | null | undefined,
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<RuntimeConnection | null> {
  if (!target || target.isLocal) {
    return connectRuntime(options.env ?? process.env, { timeoutMs: options.timeoutMs });
  }

  const refusal = nodeRefusal(target);
  if (refusal) throw new Error(refusal);

  let transport: Transport;
  try {
    transport = await getTransport(target, options.timeoutMs);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // A changed host key is already a complete, actionable sentence; wrapping
    // it would bury the two fingerprints in a second prefix.
    if (message.startsWith("Host key changed")) throw new Error(message);
    throw new Error(`Could not reach ${target.host} over SSH: ${message}`);
  }

  const kind: RuntimeKind = "docker";
  const address = `ssh://${target.username}@${target.host}:${target.port}`;
  // docker-modem stores `opts.agent` and sets it on every request; the
  // dockerode types do not declare it, so the option is named here once.
  const dockerOptions: Docker.DockerOptions & { agent: Agent } = { agent: transport.agent };
  // Only the first question has a deadline. docker-modem applies `timeout` to
  // the silence of every request, and a build step, a pull or a quiet log is
  // silent for longer than any useful one. A link that dies later is noticed by
  // the SSH keepalives, which end every request on it.
  const client = new Docker(dockerOptions);

  try {
    await new Docker({ ...dockerOptions, timeout: timeoutValue(options.timeoutMs) }).ping();
  } catch (error) {
    // A dead connection is evicted; the next call reconnects and re-verifies.
    await closeServerRuntime(target.id);
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`The container daemon on ${target.host} did not answer over SSH: ${message}`);
  }

  return { client, address, kind };
}

/**
 * The address of a server's daemon for a program that is not dockerode. This
 * machine's is the one the worker uses; a remote one becomes a unix socket here
 * whose connections are SSH channels, so that program never sees the key.
 */
export async function openDaemonSocket(
  target: ServerTarget | null | undefined,
  local: RuntimeConnection,
): Promise<{ host: string; close: () => Promise<void> }> {
  if (!target || target.isLocal) {
    const host = process.env.DOCKER_HOST || `unix://${local.address}`;
    return { host, close: async () => undefined };
  }
  const { client, channels } = await getTransport(target);
  const socketPath = target.socketPath ?? "";
  const directory = await mkdtemp(join(tmpdir(), "enerthya-daemon-"));
  const sockets = new Set<Socket>();
  // The client says it is done by closing its half and still reads the answer.
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    sockets.add(socket);
    // Counted like the requests of dockerode, so a long build is never idle.
    channels.active += 1;
    channels.touch();
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      sockets.delete(socket);
      channels.active = Math.max(0, channels.active - 1);
      channels.touch();
    });
    openDaemonChannel(client, socketPath).then(
      (channel) => {
        channel.on("error", () => socket.destroy());
        channel.on("close", () => socket.destroy());
        socket.pipe(channel).pipe(socket);
      },
      () => socket.destroy(),
    );
  });
  const path = join(directory, "docker.sock");
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
  return {
    host: `unix://${path}`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    },
  };
}

/**
 * A local listener on `127.0.0.1:0` whose connections become `direct-tcpip`
 * channels to `host:port` on the remote side. The health check and, later, the
 * proxy admin API use the address on this machine so `fetch` needs no special
 * transport of its own.
 */
export function openTunnel(client: Client, host: string, port: number): Promise<Tunnel> {
  return new Promise((resolve, reject) => {
    const sockets = new Set<Socket>();
    const server: NetServer = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => socket.destroy());

      client.forwardOut(
        "127.0.0.1",
        Math.floor(Math.random() * 60_000) + 1,
        host,
        port,
        (error, stream) => {
          if (error) {
            socket.destroy();
            return;
          }
          stream.on("error", () => socket.destroy());
          stream.on("close", () => socket.destroy());
          socket.pipe(stream).pipe(socket);
        },
      );
    });

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("The tunnel did not bind a loopback port."));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        port: address.port,
        close: () =>
          new Promise<void>((done) => {
            for (const socket of sockets) socket.destroy();
            sockets.clear();
            server.close(() => done());
          }),
      });
    });
  });
}

/**
 * Where the worker polls a container's health.
 *
 * Locally that is the loopback port Docker published. On a remote host the
 * port is published on that host's loopback, which this machine cannot reach,
 * so the poll goes through a tunnel on the same SSH connection the deploy
 * already holds. The caller closes the tunnel when the poll is done.
 */
export async function openHealthcheckTunnel(
  target: ServerTarget | null | undefined,
  hostPort: number,
  options: { timeoutMs?: number } = {},
): Promise<{ url: string; close: () => Promise<void> }> {
  if (!target || target.isLocal) {
    return { url: `http://127.0.0.1:${hostPort}`, close: async () => undefined };
  }
  const transport = await getTransport(target, options.timeoutMs);
  // Asked first: through the tunnel a refusal looks like an application that
  // does not answer, and the poll would wait its full minute to say so.
  const refusal = await probeForwarding(transport.client, hostPort);
  if (refusal) throw new Error(refusal);
  return openTunnel(transport.client, "127.0.0.1", hostPort);
}

/**
 * Runs one fixed command on a remote server over its cached SSH connection and
 * returns stdout. Callers pass constants only: nothing a user typed reaches it.
 */
export async function runServerCommand(
  target: ServerTarget,
  command: string,
  timeoutMs = 10_000,
): Promise<string> {
  // Only SSH is needed here, not the daemon, so only a missing key refuses.
  if (!target.privateKey) throw new Error(nodeRefusal(target) ?? "No private key is stored.");
  const transport = await getTransport(target, timeoutMs);
  return new Promise<string>((resolve, reject) => {
    transport.client.exec(command, (error, stream) => {
      if (error) return reject(error);
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        stream.close();
        reject(new Error(`${target.host} did not finish the command in time.`));
      }, timeoutMs);
      stream.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      stream.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      stream.on("close", (code: number | null) => {
        clearTimeout(timer);
        if (code === 0) resolve(stdout);
        else
          reject(new Error(stderr.trim() || `The command exited with ${code} on ${target.host}.`));
      });
    });
  });
}
