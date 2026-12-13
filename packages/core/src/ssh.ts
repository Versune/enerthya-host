import { createHash } from "node:crypto";
import { Client } from "ssh2";

/**
 * A short connection probe, not the worker's job. It answers four things and
 * disconnects: the key works, the host answers, which container runtime is
 * installed, and whether that runtime's daemon actually answers on a socket.
 * Periodic health checks belong to the worker.
 */

export type SshTarget = {
  host: string;
  port: number;
  username: string;
  privateKey: string;
  /** Pinned on first connect; a different key is refused, not trusted. */
  expectedHostKey?: string | null;
};

/**
 * `ok` is the SSH half: the key worked and the host answered. `daemon` is the
 * runtime half: a daemon answered `docker info` (or `podman info`) rather than
 * just the CLI printing its own version. A host can be `ok` with `daemon:
 * false`, which is exactly what the old probe could not tell apart from a host
 * that is ready to deploy to.
 */
export type ProbeResult =
  | {
      ok: true;
      runtime: "podman" | "docker" | null;
      /** The daemon's version; null when no daemon answered. */
      version: string | null;
      /** Whether a daemon answered, not only the CLI binary. */
      daemon: boolean;
      /** The daemon socket found on the host, when one was found. */
      socketPath: string | null;
      /** Why the daemon check failed; null when it passed. */
      error: string | null;
      /** Why the health check could not reach an application; null when it can. */
      forwardingError: string | null;
      fingerprint: string;
    }
  | { ok: false; error: string };

/** OpenSSH-style fingerprint: SHA256:<base64 without padding>. */
export function hostKeyFingerprint(key: Buffer): string {
  return `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
}

export function checkHostKey(
  key: Buffer,
  expected?: string | null,
): { ok: boolean; fingerprint: string } {
  const fingerprint = hostKeyFingerprint(key);
  return { ok: !expected || expected === fingerprint, fingerprint };
}

/**
 * One round trip answers everything the panel records. `docker --version`
 * proves the client is installed, not that the daemon is reachable, so the
 * daemon check asks the daemon for its own version and the socket check asks
 * the filesystem which socket exists. Output is a line protocol parsed by
 * `parseProbeOutput`; every command's stderr is folded into its own line so a
 * dead daemon becomes the row's error instead of disappearing with the SSH
 * channel.
 */
export const SOCKET_CANDIDATES = [
  "/var/run/docker.sock",
  "/run/podman/podman.sock",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: shell expansion, not TypeScript.
  "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/podman/podman.sock",
] as const;

export const PROBE_COMMAND = [
  `for socket in ${SOCKET_CANDIDATES.map((path) => `"${path}"`).join(" ")}; do`,
  '  if [ -S "$socket" ]; then printf "socket %s\\n" "$socket"; fi',
  "done",
  "if command -v docker >/dev/null 2>&1; then",
  '  out=$(docker info --format "{{.ServerVersion}}" 2>&1); code=$?',
  '  printf "daemon docker %s %s\\n" "$code" "$(printf %s "$out" | tr "\\n" " " | cut -c1-2000)"',
  "fi",
  "if command -v podman >/dev/null 2>&1; then",
  "  out=$(podman info --format json 2>&1); code=$?",
  '  printf "daemon podman %s %s\\n" "$code" "$(printf %s "$out" | tr "\\n" " " | cut -c1-16000)"',
  "fi",
].join("\n");

export type ProbeSummary = {
  runtime: "podman" | "docker" | null;
  version: string | null;
  daemon: boolean;
  socketPath: string | null;
  error: string | null;
};

type DaemonAnswer = {
  runtime: "docker" | "podman";
  ok: boolean;
  version: string | null;
  error: string | null;
};

const MAX_ERROR_CHARS = 500;

/** Docker and Podman are Docker-only on remote hosts in v1, so Docker wins a tie. */
const RUNTIME_ORDER = ["docker", "podman"] as const;

function versionText(text: string): string | null {
  // Bounded quantifiers: the payload can be an error message from the host and
  // an unbounded `\d+\.\d+` backtracks quadratically on a long run of digits.
  const match = /(\d{1,4}\.\d{1,4}(?:\.\d{1,4})?)/.exec(text);
  return match?.[1] ?? null;
}

/** `docker info --format '{{.ServerVersion}}'` prints the version alone. */
function dockerVersion(output: string): string | null {
  return versionText(output);
}

/** `podman info --format json` carries it under version.Version. */
function podmanVersion(output: string): string | null {
  try {
    const info = JSON.parse(output) as { version?: { Version?: string } };
    return versionText(info.version?.Version ?? "");
  } catch {
    // The payload is length-capped, so a large host section can truncate the
    // JSON before version is reached; the key is still readable in the text.
    const match = /"Version"\s*:\s*"([^"]+)"/.exec(output);
    return versionText(match?.[1] ?? "");
  }
}

function trimError(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > MAX_ERROR_CHARS
    ? `${collapsed.slice(0, MAX_ERROR_CHARS)} … [truncated]`
    : collapsed;
}

function socketFor(runtime: "docker" | "podman", sockets: string[]): string | null {
  if (runtime === "docker") return sockets.find((path) => path.endsWith("/docker.sock")) ?? null;
  return (
    sockets.find((path) => path.endsWith("/podman/podman.sock")) ??
    sockets.find((path) => path.includes("podman")) ??
    null
  );
}

/**
 * Turns the probe's line protocol into the one answer the panel stores. Lines
 * it does not recognise are ignored so a login banner or a motd cannot break
 * the probe.
 */
export function parseProbeOutput(text: string): ProbeSummary {
  const sockets: string[] = [];
  const daemons: DaemonAnswer[] = [];

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("socket ")) {
      const path = line.slice("socket ".length).trim();
      if (path) sockets.push(path);
      continue;
    }

    const match = /^daemon (docker|podman) (\d+)(?: (.*))?$/.exec(line);
    if (!match) continue;

    const runtime = match[1] as "docker" | "podman";
    const code = Number(match[2]);
    const output = (match[3] ?? "").trim();

    if (code !== 0) {
      daemons.push({
        runtime,
        ok: false,
        version: null,
        error: trimError(output || `The ${runtime} daemon did not answer (exit code ${code}).`),
      });
      continue;
    }

    const version = runtime === "podman" ? podmanVersion(output) : dockerVersion(output);
    daemons.push(
      version
        ? { runtime, ok: true, version, error: null }
        : {
            runtime,
            ok: false,
            version: null,
            error: trimError(
              `The ${runtime} daemon answered without a readable version: ${output}`,
            ),
          },
    );
  }

  const answered = RUNTIME_ORDER.map((runtime) =>
    daemons.find((answer) => answer.runtime === runtime && answer.ok),
  ).find(Boolean);
  const attempted = RUNTIME_ORDER.map((runtime) =>
    daemons.find((answer) => answer.runtime === runtime),
  ).find(Boolean);
  const chosen = answered ?? attempted ?? null;

  if (!chosen) {
    return {
      runtime: null,
      version: null,
      daemon: false,
      socketPath: null,
      error: "No Docker or Podman client is installed on this host.",
    };
  }

  return {
    runtime: chosen.runtime,
    version: chosen.version,
    daemon: chosen.ok,
    socketPath: socketFor(chosen.runtime, sockets),
    error: chosen.error,
  };
}

/**
 * Whether SSH lets the panel reach a port on the host's loopback, where every
 * application publishes. Null when it does. A port nobody listens on is not a
 * refusal: the server tried it.
 */
export function probeForwarding(client: Client, port: number): Promise<string | null> {
  return new Promise((resolve) => {
    client.forwardOut("127.0.0.1", 0, "127.0.0.1", port, (error, stream) => {
      stream?.end();
      const reason = (error as (Error & { reason?: unknown }) | undefined)?.reason;
      resolve(
        reason === ADMINISTRATIVELY_PROHIBITED
          ? "The SSH server does not let the panel reach the applications it starts. Set AllowTcpForwarding yes in /etc/ssh/sshd_config on that host and restart sshd."
          : null,
      );
    });
  });
}

/** RFC 4254, section 5.1: the server's configuration refused the channel. */
const ADMINISTRATIVELY_PROHIBITED = 1;

export function probeServer(target: SshTarget, timeoutMs = 10_000): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const client = new Client();
    let settled = false;
    let fingerprint = "";
    let refusedHostKey = false;

    const finish = (result: ProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.end();
      resolve(result);
    };

    const failure = (error: string) =>
      finish({
        ok: false,
        error: refusedHostKey
          ? `Host key changed. Expected ${target.expectedHostKey}, got ${fingerprint}.`
          : error,
      });

    const timer = setTimeout(
      () => finish({ ok: false, error: `timed out after ${timeoutMs}ms` }),
      timeoutMs,
    );

    client.on("error", (error) => failure(error.message));

    // A refused host key can end the handshake without an `error` event, and
    // answering `ok: true` there would report a host the probe never reached.
    client.on("close", () =>
      failure("The connection closed before the probe could run its commands."),
    );

    client.on("ready", () => {
      client.exec(PROBE_COMMAND, (error, stream) => {
        if (error) return failure(error.message);
        let output = "";
        let stderr = "";
        stream.on("data", (chunk: Buffer) => {
          output += chunk.toString();
        });
        stream.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        stream.on("error", (error: Error) => failure(error.message));
        stream.on("close", () => {
          const summary = parseProbeOutput(output);
          // stderr here is the remote shell talking, not the runtimes: each
          // command above folds its own stderr into the line protocol.
          if (!summary.daemon && stderr.trim()) summary.error = trimError(stderr);
          void probeForwarding(client, target.port).then((forwardingError) =>
            finish({ ok: true, ...summary, forwardingError, fingerprint }),
          );
        });
      });
    });

    client.connect({
      host: target.host,
      port: target.port,
      username: target.username,
      privateKey: target.privateKey,
      readyTimeout: timeoutMs,
      hostVerifier: (key: Buffer) => {
        const check = checkHostKey(key, target.expectedHostKey);
        fingerprint = check.fingerprint;
        refusedHostKey = !check.ok;
        return check.ok;
      },
    });
  });
}
