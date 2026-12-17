import { connectRuntime, missingRuntimeMessage } from "@enerthya/core/runtime";
import {
  type ChannelListener,
  getDb,
  listenToChannel,
  notifyChannel,
  patchLocalServers,
} from "@enerthya/db";
import { logger } from "./log";

/**
 * What the machine offers, read where the runtime is: in the worker.
 *
 * In the installed stack the panel container has no socket; asking the panel
 * there can only ever answer "no runtime". The panel sends the probe request
 * over a Postgres channel and this is the answer.
 */
export type LocalRuntimeProbe = {
  runtime: "docker" | "podman" | null;
  version: string | null;
  socketPath: string | null;
  error: string | null;
};

export async function probeLocalRuntime(): Promise<LocalRuntimeProbe> {
  let runtime: Awaited<ReturnType<typeof connectRuntime>>;
  try {
    runtime = await connectRuntime(process.env, { timeoutMs: 4_000 });
  } catch (error) {
    return {
      runtime: null,
      version: null,
      socketPath: null,
      error: error instanceof Error ? error.message : "Could not reach the container runtime.",
    };
  }
  if (!runtime) {
    return { runtime: null, version: null, socketPath: null, error: missingRuntimeMessage() };
  }
  try {
    const info = (await runtime.client.info()) as { ServerVersion?: string };
    return {
      runtime: runtime.kind,
      version: info.ServerVersion ?? null,
      socketPath: runtime.address,
      error: null,
    };
  } catch (error) {
    return {
      runtime: null,
      version: null,
      socketPath: null,
      error: error instanceof Error ? error.message : "Could not read the container runtime.",
    };
  }
}

/**
 * The panel wrote the local row before the worker was up — or wrote what the
 * panel could see, which is nothing in the installed stack. The worker puts
 * its own reading there for every organization at boot.
 */
export async function publishLocalRuntime(db: ReturnType<typeof getDb> = getDb()): Promise<number> {
  const probe = await probeLocalRuntime();
  const now = new Date();
  return patchLocalServers(db, {
    status: probe.runtime ? "ready" : "unreachable",
    runtime: probe.runtime,
    dockerVersion: probe.version,
    socketPath: probe.socketPath,
    lastProbeAt: now,
    lastProbeError: probe.error,
    lastSeenAt: probe.runtime ? now : null,
    updatedAt: now,
  });
}

export function startRuntimeProbeServer(databaseUrl: string): ChannelListener {
  const db = getDb();

  void publishLocalRuntime(db).catch((error: unknown) =>
    logger.error({ err: (error as Error).message }, "could not publish the local runtime"),
  );

  return listenToChannel(databaseUrl, "runtime_probe_request", (payload) => {
    let requestId: string;
    try {
      const message = JSON.parse(payload) as { id?: unknown };
      if (typeof message.id !== "string") return;
      requestId = message.id;
    } catch {
      return;
    }
    void probeLocalRuntime()
      .then((probe) => notifyChannel(db, "runtime_probe", JSON.stringify({ id: requestId, probe })))
      .catch((error: unknown) =>
        logger.error({ err: (error as Error).message }, "runtime probe failed"),
      );
  });
}
