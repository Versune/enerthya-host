import { access } from "node:fs/promises";
import { Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import Docker from "dockerode";
import tar from "tar-fs";
import { splitForNotify } from "./notify-size";
import type { RegistryAuth } from "./registry";
import type { ContainerStatsPayload } from "./stats";

/**
 * The worker talks to a Docker-compatible API. Docker and Podman both serve
 * it, so the same code drives either; the only difference is where the socket
 * lives and what the error message calls it.
 */
export type RuntimeKind = "docker" | "podman";

export type RuntimeConnection = {
  client: Docker;
  address: string;
  kind: RuntimeKind;
};

export type CreateContainerSpec = {
  name: string;
  image: string;
  containerPort: number;
  /** A service has no HTTP port; nothing is exposed or published for it. */
  publishPort?: boolean;
  /** Backups use "no": a restart policy would keep a database copy alive. */
  restartPolicy?: "no" | "always" | "unless-stopped";
  labels: Record<string, string>;
  /** KEY=value pairs handed to the container. */
  env?: string[];
  /** Host paths or named volumes mounted into the container. */
  volumes?: { source: string; target: string }[];
  /** Overrides the image's CMD, in exec form. */
  command?: string[];
  /** A user-defined network to join; the container is attached to it alone. */
  network?: string;
  /** Names the container answers to on that network. */
  networkAliases?: string[];
  /** Further networks, joined before the process starts. */
  joinNetworks?: string[];
  /** Docker health check, already parsed from the Compose file. */
  healthcheck?: {
    test: string[];
    intervalSeconds: number;
    timeoutSeconds: number;
    retries: number;
    startPeriodSeconds: number;
  };
  /** Hard memory ceiling in MiB; swap is disabled at the same value. */
  memoryMb?: number;
  /** CPU limit in nano-CPUs (1e9 = one core). */
  nanoCpus?: number;
  /** Maximum number of processes inside the container. */
  pidsLimit?: number;
};

/** Docker's default json-file driver grows forever; rotate it per container. */
export function logConfig() {
  return { Type: "json-file", Config: { "max-size": "10m", "max-file": "3" } };
}

export function resourceHostConfig(
  spec: Pick<CreateContainerSpec, "memoryMb" | "nanoCpus" | "pidsLimit">,
) {
  const bytes = spec.memoryMb ? spec.memoryMb * 1024 * 1024 : undefined;
  return {
    ...(bytes ? { Memory: bytes, MemorySwap: bytes } : {}),
    ...(spec.nanoCpus ? { NanoCpus: spec.nanoCpus } : {}),
    ...(spec.pidsLimit ? { PidsLimit: spec.pidsLimit } : {}),
  };
}

function parseDockerHost(value: string): Docker.DockerOptions | null {
  if (value.startsWith("unix://")) {
    const socketPath = value.slice("unix://".length);
    return socketPath ? { socketPath } : null;
  }
  if (value.startsWith("tcp://") || value.startsWith("http://")) {
    const url = new URL(value.replace(/^tcp:/, "http:"));
    return { host: url.hostname, port: Number(url.port || 2375) };
  }
  return null;
}

export function describeRuntime(options: Docker.DockerOptions): {
  address: string;
  kind: RuntimeKind;
} {
  if (options.socketPath) {
    return {
      address: options.socketPath,
      kind: options.socketPath.includes("podman") ? "podman" : "docker",
    };
  }
  return { address: `${options.host}:${options.port}`, kind: "docker" };
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Candidate sockets in the order they are tried when DOCKER_HOST is unset.
 * The rootless Podman socket is included because that is what a developer on
 * a workstation has; the system Docker socket is what a server has.
 */
async function defaultCandidates(env: NodeJS.ProcessEnv): Promise<Docker.DockerOptions[]> {
  const runtimeDir = env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 1000}`;
  const paths = [
    "/var/run/docker.sock",
    `${runtimeDir}/podman/podman.sock`,
    "/run/podman/podman.sock",
  ];
  const candidates: Docker.DockerOptions[] = [];
  for (const path of paths) {
    if (await exists(path)) candidates.push({ socketPath: path });
  }
  return candidates;
}

export async function connectRuntime(
  env: NodeJS.ProcessEnv = process.env,
  options: { timeoutMs?: number } = {},
): Promise<RuntimeConnection | null> {
  let candidates: Docker.DockerOptions[];
  if (env.DOCKER_HOST) {
    const parsed = parseDockerHost(env.DOCKER_HOST);
    if (!parsed) {
      throw new Error(`DOCKER_HOST must be a unix:// or tcp:// address, not ${env.DOCKER_HOST}`);
    }
    candidates = [parsed];
  } else {
    candidates = await defaultCandidates(env);
  }

  for (const candidate of candidates) {
    const client = new Docker({ ...candidate, timeout: options.timeoutMs });
    try {
      await client.ping();
      return { client, ...describeRuntime(candidate) };
    } catch {
      // Try the next socket. A dead one is not an error until none answer.
    }
  }
  return null;
}

export function missingRuntimeMessage(): string {
  return "No container runtime answered. Set DOCKER_HOST to the Docker socket, or start the Podman API service (podman system service --time 0).";
}

/** The common reasons in words; anything else keeps what the runtime said. */
function whyNotPulled(reason: string): string {
  if (/connection refused|no such host|i\/o timeout|context deadline|TLS handshake/i.test(reason)) {
    return `The registry did not answer. (${reason})`;
  }
  if (/access denied|unauthorized|not found|manifest unknown|does not exist/i.test(reason)) {
    return `It does not exist, or it is private. (${reason})`;
  }
  return reason;
}

export async function pullImage(
  client: Docker,
  reference: string,
  auth?: RegistryAuth,
): Promise<void> {
  try {
    // An image the registry refuses fails here, one that breaks midway below.
    const stream = await client.pull(reference, auth ? { authconfig: auth } : {});
    await new Promise<void>((resolve, reject) => {
      client.modem.followProgress(stream, (error: Error | null) =>
        error ? reject(error) : resolve(),
      );
    });
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error))
      .replace(/^\(HTTP code \d+\) [^-]* - /, "")
      .trim();
    throw new Error(`Could not download the image ${reference}. ${whyNotPulled(reason)}`);
  }
}

export async function buildImage(
  client: Docker,
  contextDir: string,
  tag: string,
  dockerfile = "Dockerfile",
  buildArgs: Record<string, string> = {},
  labels: Record<string, string> = {},
): Promise<void> {
  const context = tar.pack(contextDir);
  const stream = await client.buildImage(context, {
    t: tag,
    dockerfile,
    buildargs: buildArgs,
    labels,
  });
  await new Promise<void>((resolve, reject) => {
    client.modem.followProgress(
      stream,
      (error: Error | null) => {
        if (error) reject(new Error(`The build failed: ${error.message}`));
        else resolve();
      },
      (event: { error?: string }) => {
        if (event.error) reject(new Error(`The build failed: ${event.error}`));
      },
    );
  });
}

/**
 * Every published container port is bound to loopback. The reverse proxy dials
 * 127.0.0.1, and nothing else should reach an application, a managed database
 * or a verification container directly — a public binding would bypass Caddy
 * and therefore TLS.
 */
export function portBindings(containerPort: number) {
  return { [`${containerPort}/tcp`]: [{ HostIp: "127.0.0.1", HostPort: "" }] };
}

/** Whether the runtime already holds this image locally. */
export async function imageExists(client: Docker, reference: string): Promise<boolean> {
  try {
    await client.getImage(reference).inspect();
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the daemon keeps images in containerd. New installs do; one upgraded
 * from an earlier Docker keeps the old store, where the BuildKit inside the
 * daemon cannot merge layers.
 */
export async function storesImagesInContainerd(client: Docker): Promise<boolean> {
  const info = (await client.info()) as { DriverStatus?: [string, string][] };
  return (info.DriverStatus ?? []).some(
    ([key, value]) => key === "driver-type" && value.startsWith("io.containerd.snapshotter"),
  );
}

/** A container that did not stay up, with what it had written by then. */
export class ContainerStoppedError extends Error {
  constructor(
    message: string,
    readonly output: string[],
  ) {
    super(message);
  }
}

const OUTPUT_LINES = 40;
const OUTPUT_LINE_CHARS = 500;

/** The last lines a container wrote to both streams, empty ones left out. */
export async function tailContainer(
  client: Docker,
  containerId: string,
  options: { lines: number; lineChars: number; timestamps?: boolean },
): Promise<string[]> {
  const raw = await client.getContainer(containerId).logs({
    stdout: true,
    stderr: true,
    tail: options.lines,
    timestamps: options.timestamps ?? false,
  });
  const chunks: Buffer[] = [];
  // Without a TTY each frame starts with eight bytes: the stream, three
  // zeros and the length of what follows.
  for (let at = 0; at + 8 <= raw.length; ) {
    const size = raw.readUInt32BE(at + 4);
    chunks.push(raw.subarray(at + 8, at + 8 + size));
    at += 8 + size;
  }
  return Buffer.concat(chunks)
    .toString("utf8")
    .split("\n")
    .map((line) => boundLogLine(line.trimEnd(), options.lineChars))
    .filter((line) => line.length > 0)
    .slice(-options.lines);
}

/**
 * The last lines a container wrote. Best effort: it explains a failure, so it
 * must never replace one with an error of its own.
 */
export async function readContainerOutput(client: Docker, containerId: string): Promise<string[]> {
  try {
    return await tailContainer(client, containerId, {
      lines: OUTPUT_LINES,
      lineChars: OUTPUT_LINE_CHARS,
    });
  } catch {
    return [];
  }
}

export async function createAndStart(
  client: Docker,
  spec: CreateContainerSpec,
): Promise<{ id: string; hostPort: number }> {
  const portKey = `${spec.containerPort}/tcp`;
  const publish = spec.publishPort !== false;
  const container = await client.createContainer({
    name: spec.name,
    Image: spec.image,
    Labels: spec.labels,
    Env: spec.env,
    ...(spec.command ? { Cmd: spec.command } : {}),
    ...(spec.healthcheck
      ? {
          Healthcheck: {
            Test: spec.healthcheck.test,
            Interval: spec.healthcheck.intervalSeconds * 1_000_000_000,
            Timeout: spec.healthcheck.timeoutSeconds * 1_000_000_000,
            Retries: spec.healthcheck.retries,
            StartPeriod: spec.healthcheck.startPeriodSeconds * 1_000_000_000,
          },
        }
      : {}),
    ...(publish ? { ExposedPorts: { [portKey]: {} } } : {}),
    ...(spec.network
      ? {
          NetworkingConfig: {
            EndpointsConfig: {
              [spec.network]: spec.networkAliases?.length ? { Aliases: spec.networkAliases } : {},
            },
          },
        }
      : {}),
    HostConfig: {
      ...(publish ? { PortBindings: portBindings(spec.containerPort) } : {}),
      RestartPolicy: { Name: spec.restartPolicy ?? "unless-stopped" },
      Binds: spec.volumes?.map((volume) => `${volume.source}:${volume.target}`),
      LogConfig: logConfig(),
      ...resourceHostConfig(spec),
    },
  });

  try {
    for (const network of spec.joinNetworks ?? []) {
      await connectToNetwork(client, network, container.id);
    }
  } catch (error) {
    // The caller never learns this id, so nothing else would remove it.
    await container.remove({ force: true }).catch(() => undefined);
    throw error;
  }

  await container.start();
  if (!publish) return { id: container.id, hostPort: 0 };

  const info = await container.inspect();
  const binding = info.NetworkSettings.Ports?.[portKey]?.[0];
  const hostPort = binding?.HostPort ? Number(binding.HostPort) : Number.NaN;
  if (!Number.isInteger(hostPort)) {
    const output = await readContainerOutput(client, container.id);
    // The caller never learns this id, and the restart policy would keep
    // starting a container nobody knows about.
    await container.remove({ force: true }).catch(() => undefined);
    throw new ContainerStoppedError(
      // The restart policy may already have started it again.
      info.State.Running && !info.State.Restarting && info.RestartCount === 0
        ? `The runtime started ${spec.name} but did not publish port ${spec.containerPort}.`
        : `The application stops right after it starts, with exit code ${info.State.ExitCode}. Its last output is in the deployment log.`,
      output,
    );
  }
  return { id: container.id, hostPort };
}

/** What the server has to give. */
export async function readServerCapacity(
  client: Docker,
): Promise<{ memoryBytes: number; cpus: number }> {
  const info = (await client.info()) as { MemTotal?: number; NCPU?: number };
  return { memoryBytes: info.MemTotal ?? 0, cpus: info.NCPU ?? 0 };
}

/** The exit code is null when the container was up each time it was looked at. */
export type ContainerStop = { outOfMemory: boolean; exitCode: number | null };

/**
 * Why a container is not staying up, or null when it is. The runtime forgets
 * that the system stopped one for its memory each time it starts it again, and
 * the restart policy does that within seconds, so a container that restarts is
 * asked more than once.
 */
export async function whyContainerStopped(
  client: Docker,
  containerId: string,
): Promise<ContainerStop | null> {
  let stop: ContainerStop | null = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const info = await client
      .getContainer(containerId)
      .inspect()
      .catch(() => null);
    if (!info) return stop;
    const { State, RestartCount } = info;
    if (State.OOMKilled) return { outOfMemory: true, exitCode: State.ExitCode };
    if (State.Running && !State.Restarting) {
      if (RestartCount === 0) return null;
      // Up for a moment: it has no exit code now, the next look may have one.
      stop ??= { outOfMemory: false, exitCode: null };
    } else {
      // A job that did its work and ended is not a container that failed.
      if (!State.Restarting && RestartCount === 0 && State.ExitCode === 0) return null;
      stop = { outOfMemory: false, exitCode: State.ExitCode };
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  return stop;
}

export async function readContainerStats(
  client: Docker,
  containerId: string,
): Promise<ContainerStatsPayload> {
  const container = client.getContainer(containerId);
  return (await container.stats({ stream: false })) as unknown as ContainerStatsPayload;
}

export async function stopAndRemove(client: Docker, id: string): Promise<void> {
  const container = client.getContainer(id);
  try {
    await container.stop({ t: 10 });
  } catch {
    // Already stopped.
  }
  try {
    await container.remove({ force: true });
  } catch {
    // Already gone.
  }
}

export async function listApplicationContainers(
  client: Docker,
  applicationId: string,
): Promise<{ id: string; state: string; labels: Record<string, string> }[]> {
  const containers = await client.listContainers({
    all: true,
    filters: { label: [`enerthya.application=${applicationId}`] },
  });
  return containers.map((container) => ({
    id: container.Id,
    state: container.State,
    // The labels name the deployment and the service, which is how a swap
    // tells this stack's containers from the previous one's.
    labels: container.Labels ?? {},
  }));
}

/** Only 2xx is healthy: a 404 or a redirect means the application is not
 * answering the way its health check promises. */
export function isHealthy(status: number): boolean {
  return status >= 200 && status < 300;
}

/**
 * Restarts after which waiting longer is pointless. The runtime doubles the
 * pause before each one, so this is about half a minute: enough for an
 * application that exits until its database is ready.
 */
const HOPELESS_RESTARTS = 8;

/** How often the runtime had to start this container again; 0 when unknown. */
export async function countRestarts(client: Docker, containerId: string): Promise<number> {
  const info = await client
    .getContainer(containerId)
    .inspect()
    .catch(() => null);
  return info?.RestartCount ?? 0;
}

/**
 * Polls a URL until it answers 2xx or the deadline passes. Given `restarts`, it
 * also stops once the application behind the URL has restarted too many times.
 */
export async function waitForHealthy(
  url: string,
  {
    timeoutMs = 60_000,
    intervalMs = 2_000,
    restarts,
  }: { timeoutMs?: number; intervalMs?: number; restarts?: () => Promise<number> } = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = "no response";
  while (Date.now() < deadline) {
    try {
      // redirect: "manual" — a redirect to a login page or an external host
      // is not the application answering its own health check.
      const response = await fetch(url, {
        signal: AbortSignal.timeout(3_000),
        redirect: "manual",
      });
      await response.body?.cancel();
      if (isHealthy(response.status)) return;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : "unreachable";
    }
    const count = (await restarts?.()) ?? 0;
    if (count >= HOPELESS_RESTARTS) {
      throw new Error(
        `The health check was given up: the application restarted ${count} times without answering.`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(
    `The health check at ${url} did not pass within ${Math.round(timeoutMs / 1000)}s (last: ${last}).`,
  );
}

/**
 * Waits for the health check Docker runs inside the container, the one a
 * Compose file declares. It is a different signal from the HTTP poll: a
 * service can answer before its dependencies are ready, and a file that asked
 * for `healthcheck` gets the answer it asked for.
 */
export async function waitForContainerHealthy(
  client: Docker,
  containerId: string,
  { timeoutMs = 120_000, intervalMs = 2_000 }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = "no health status";
  while (Date.now() < deadline) {
    const info = await client.getContainer(containerId).inspect();
    const health = info.State?.Health;
    if (health?.Status === "healthy") return;
    last = health?.Status ?? "no health status";
    if (health?.Status === "unhealthy") {
      const output = health.Log.at(-1)?.Output?.trim();
      throw new Error(
        `The container health check failed${output ? `: ${output.slice(0, 300)}` : "."}`,
      );
    }
    if (!info.State?.Running) {
      throw new Error(`The container stopped before its health check passed (${last}).`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(
    `The container health check did not pass within ${Math.round(timeoutMs / 1000)}s (last: ${last}).`,
  );
}

export function containerName(slug: string, deploymentId: string): string {
  const safe = slug
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `enerthya-${safe || "app"}-${deploymentId.slice(0, 8)}`;
}

/**
 * Follows a container's output. Each complete line goes to `onLine`; the
 * returned function stops the stream. Logs arrive multiplexed (stdout/stderr),
 * so demuxStream is what turns them into text.
 */
export const MAX_PARTIAL_LINE_BYTES = 16 * 1024;

/**
 * Turns a byte stream into complete lines while bounding the unterminated tail.
 *
 * Docker delivers log output as written and does not insert a newline, so a
 * container can emit one enormous line. Keeping that tail in a plain string
 * without a cap lets a tenant image exhaust the shared worker's heap. Once the
 * tail reaches the cap the rest of that line is dropped until the next newline
 * and a truncation marker is emitted.
 */
export function createLineWriter(
  onLine: (line: string) => void,
  maxPartialBytes = MAX_PARTIAL_LINE_BYTES,
): (chunk: Buffer) => void {
  let pending = "";
  let discarding = false;

  return (chunk: Buffer) => {
    let text = chunk.toString("utf8");
    for (;;) {
      const newline = text.indexOf("\n");
      if (newline === -1) {
        if (!discarding) {
          const room = maxPartialBytes - pending.length;
          if (room > 0) pending += text.slice(0, room);
          if (text.length > room) discarding = true;
        }
        return;
      }

      const head = text.slice(0, newline);
      if (!discarding) {
        const room = maxPartialBytes - pending.length;
        const line = room > 0 ? pending + head.slice(0, room) : pending;
        if (line.trim()) onLine(line.slice(0, 4000));
        if (head.length > room) {
          onLine("[enerthya] log line truncated: exceeds 16 KiB without a newline");
        }
      }
      pending = "";
      discarding = false;
      text = text.slice(newline + 1);
    }
  };
}

/** Long enough to read, short enough that a page of lines stays light. */
export const MAX_NOTIFY_LINE_CHARS = 1500;

/**
 * Also bounded in bytes: a line of control characters is six times its length
 * once it travels, and Postgres refuses what does not fit a notification.
 */
export function boundLogLine(line: string, maxChars = MAX_NOTIFY_LINE_CHARS): string {
  const head = splitForNotify(line.slice(0, maxChars))[0] ?? "";
  return head.length === line.length ? line : `${head} … [truncated]`;
}

export function streamContainerLogs(
  client: Docker,
  containerId: string,
  onLine: (line: string) => void,
  { tail = 200, onEnd }: { tail?: number; onEnd?: () => void } = {},
): () => void {
  const container = client.getContainer(containerId);
  type LogStream = NodeJS.ReadableStream & { destroy?: () => void };
  let opened: LogStream | null = null;
  let stopped = false;
  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    onEnd?.();
  };
  const writeLines = createLineWriter((line) => {
    if (!stopped) onLine(line);
  });

  const sink = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      writeLines(chunk);
      callback();
    },
  });

  container
    .logs({ follow: true, stdout: true, stderr: true, tail })
    .then((raw) => {
      const stream = raw as unknown as LogStream;
      if (stopped) {
        stream.on?.("error", () => undefined);
        try {
          stream.destroy?.();
        } catch {
          // The container may have gone away first.
        }
        finish();
        return;
      }
      opened = stream;
      // Attach error/end listeners so a dropped SSH or daemon stream reports
      // why it stopped instead of crashing the worker or stalling silently.
      stream.on?.("error", (error: unknown) => {
        if (!stopped) {
          const message = error instanceof Error ? error.message : String(error);
          onLine(`[enerthya] container log stream lost: ${message}`);
        }
        finish();
      });
      stream.on?.("end", finish);
      stream.on?.("close", finish);
      client.modem.demuxStream(stream, sink, sink);
    })
    .catch((error: Error) => {
      if (!stopped) onLine(`[enerthya] could not read the container log: ${error.message}`);
      finish();
    });

  return () => {
    stopped = true;
    finish();
    try {
      opened?.destroy?.();
    } catch {
      // The container may have gone away first.
    }
  };
}

export async function ensureVolume(
  client: Docker,
  name: string,
  labels: Record<string, string> = {},
): Promise<void> {
  try {
    await client.createVolume({
      Name: name,
      ...(Object.keys(labels).length ? { Labels: labels } : {}),
    });
  } catch (error) {
    // An existing volume is the normal case when a provisioning job is retried.
    const message = error instanceof Error ? error.message : String(error);
    if (!/already exists/i.test(message)) throw error;
  }
}

/**
 * Creates a user-defined network. A stack gets one per deployment so a new
 * stack's containers can start beside the old ones without name collisions,
 * and the label is what lets the orphan sweep tell the two apart.
 */
export async function createNetwork(
  client: Docker,
  name: string,
  labels: Record<string, string> = {},
): Promise<void> {
  await client.createNetwork({
    Name: name,
    ...(Object.keys(labels).length ? { Labels: labels } : {}),
  });
}

/** Creates the network unless a container, a retry or a previous run made it. */
export async function ensureNetwork(
  client: Docker,
  name: string,
  labels: Record<string, string> = {},
): Promise<void> {
  try {
    await createNetwork(client, name, labels);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/already exists/i.test(message)) throw error;
  }
}

/** Connects a container, running or not; one that is already connected is fine. */
export async function connectToNetwork(
  client: Docker,
  network: string,
  containerId: string,
): Promise<void> {
  try {
    await client.getNetwork(network).connect({ Container: containerId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/already (exists|connected|attached)/i.test(message)) throw error;
  }
}

/** Removes a stack's network; a missing or in-use network is left alone. */
export async function removeNetwork(client: Docker, name: string): Promise<void> {
  try {
    await client.getNetwork(name).remove();
  } catch {
    // Already gone, or a container is still attached: not a failure here.
  }
}

/**
 * A volume's labels, or null when it does not exist. Any other failure is
 * thrown: "the runtime did not answer" must never read as "there is no data".
 */
export async function inspectVolume(
  client: Docker,
  name: string,
): Promise<{ labels: Record<string, string> } | null> {
  try {
    const volume = await client.getVolume(name).inspect();
    return { labels: volume.Labels ?? {} };
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 404) return null;
    throw error;
  }
}

/** Whether a container of this application, running or not, mounts the volume. */
export async function isVolumeMountedBy(
  client: Docker,
  applicationId: string,
  name: string,
): Promise<boolean> {
  const containers = await client.listContainers({
    all: true,
    filters: { label: [`enerthya.application=${applicationId}`] },
  });
  return containers.some((container) => container.Mounts?.some((mount) => mount.Name === name));
}

/**
 * Destroys every volume of an application and returns the ones that are still
 * mounted elsewhere, which the runtime refuses to remove. Any other failure is
 * thrown, so a retry can finish the work.
 */
export async function removeApplicationVolumes(
  client: Docker,
  applicationId: string,
): Promise<string[]> {
  const prefix = `enerthya-app-${applicationId}-`;
  const volumes = ((await client.listVolumes()).Volumes ?? []).filter(
    (volume) =>
      volume.Labels?.["enerthya.application"] === applicationId || volume.Name.startsWith(prefix),
  );
  const inUse: string[] = [];
  for (const volume of volumes) {
    try {
      await client.getVolume(volume.Name).remove();
    } catch (error) {
      const { statusCode } = error as { statusCode?: number };
      if (statusCode === 409) inUse.push(volume.Name);
      else if (statusCode !== 404) throw error;
    }
  }
  return inUse;
}

export async function removeVolume(client: Docker, name: string): Promise<void> {
  try {
    await client.getVolume(name).remove();
  } catch {
    // A missing volume is already removed.
  }
}

/** Runs a command inside a container and returns its exit code. */
export async function execInContainer(
  client: Docker,
  containerId: string,
  command: string[],
): Promise<number> {
  const container = client.getContainer(containerId);
  const exec = await container.exec({
    Cmd: command,
    AttachStdout: true,
    AttachStderr: true,
  });
  const started = await exec.start({});
  await new Promise<void>((resolve) => {
    started.on("end", () => resolve());
    started.on("error", () => resolve());
    started.resume();
  });
  const info = await exec.inspect();
  return info.ExitCode ?? 1;
}

export type ExecSession = {
  /** Writes to the process and resolves with what it printed before `marker`. */
  ask: (input: string, marker: string) => Promise<string>;
  close: () => void;
};

/**
 * A process inside the container that stays open between requests, with its
 * input and output connected. No TTY, so nothing is echoed back or reformatted.
 */
export async function openExecSession(
  client: Docker,
  containerId: string,
  command: string[],
): Promise<ExecSession> {
  const exec = await client.getContainer(containerId).exec({
    Cmd: command,
    AttachStdin: true,
    AttachStdout: true,
    AttachStderr: true,
  });
  const stream = await exec.start({ hijack: true, stdin: true });

  let output = "";
  let errors = "";
  let ended = false;
  let check = () => {};
  const collect = (append: (text: string) => void) =>
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        append(chunk.toString("utf8"));
        check();
        callback();
      },
    });
  client.modem.demuxStream(
    stream,
    collect((text) => {
      output += text;
    }),
    collect((text) => {
      errors += text;
    }),
  );
  const finish = () => {
    ended = true;
    check();
  };
  stream.on("end", finish);
  stream.on("close", finish);
  stream.on("error", finish);

  return {
    ask(input, marker) {
      return new Promise((resolve, reject) => {
        check = () => {
          const at = output.indexOf(marker);
          if (at !== -1) {
            const answer = output.slice(0, at);
            output = output.slice(at + marker.length);
            check = () => {};
            resolve(answer);
          } else if (ended) {
            check = () => {};
            reject(
              new Error(`${command[0]} ended early: ${(errors || output).trim().slice(-300)}`),
            );
          }
        };
        stream.write(input);
        check();
      });
    },
    close() {
      stream.end();
    },
  };
}

export type TerminalSession = {
  write: (data: string) => void;
  resize: (cols: number, rows: number) => Promise<void>;
  close: () => void;
};

/**
 * A TTY attached to a shell inside the container.
 *
 * Tty:true means Docker sends the raw byte stream with no 8-byte framing, so
 * the terminal gets what the shell wrote and can write keystrokes straight
 * back. No demuxStream here for the same reason the capture path needs it.
 */
export async function openTerminal(
  client: Docker,
  containerId: string,
  options: {
    cols: number;
    rows: number;
    shell?: string[];
    /** The next chunk is read only after this settles. */
    onData: (chunk: string) => void | Promise<void>;
    onExit?: () => void;
  },
): Promise<TerminalSession> {
  const container = client.getContainer(containerId);
  const exec = await container.exec({
    Cmd: options.shell ?? ["/bin/sh"],
    AttachStdin: true,
    AttachStdout: true,
    AttachStderr: true,
    Tty: true,
  });
  // Without Tty here too, the runtime frames the output as if there were none,
  // and the frame headers end up on the screen.
  const stream = await exec.start({ hijack: true, stdin: true, Tty: true });

  void (async () => {
    const decoder = new StringDecoder("utf8");
    try {
      for await (const chunk of stream) {
        const text = decoder.write(chunk as Buffer);
        if (text) await options.onData(text);
      }
    } catch {
      // Either side closed the shell; what matters is that it ended.
    }
    options.onExit?.();
  })();

  await exec.resize({ h: options.rows, w: options.cols }).catch(() => undefined);

  return {
    write(data: string) {
      stream.write(data);
    },
    async resize(cols: number, rows: number) {
      await exec.resize({ h: rows, w: cols }).catch(() => undefined);
    },
    close() {
      stream.end();
      stream.destroy();
    },
  };
}

/** Runs a command and returns its exit code and raw output. */
export async function execCapture(
  client: Docker,
  containerId: string,
  command: string[],
  { maxBytes = 256 * 1024 * 1024, env }: { maxBytes?: number; env?: string[] } = {},
): Promise<{ code: number; output: Buffer }> {
  const container = client.getContainer(containerId);
  const exec = await container.exec({
    Cmd: command,
    AttachStdout: true,
    AttachStderr: true,
    ...(env ? { Env: env } : {}),
  });
  // hijack + demuxStream: without them a non-TTY exec delivers Docker's 8-byte
  // frame headers mixed into the output, which a binary dump cannot survive.
  const stream = await exec.start({ hijack: true, stdin: false });
  const chunks: Buffer[] = [];
  let size = 0;

  const sink = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > maxBytes) {
        callback(new Error("The command produced more output than this operation accepts."));
        return;
      }
      chunks.push(chunk);
      callback();
    },
  });
  client.modem.demuxStream(stream, sink, sink);

  await new Promise<void>((resolve, reject) => {
    stream.on("end", () => resolve());
    stream.on("close", () => resolve());
    stream.on("error", reject);
    sink.on("error", reject);
  });

  const info = await exec.inspect();
  return { code: info.ExitCode ?? 1, output: Buffer.concat(chunks) };
}
