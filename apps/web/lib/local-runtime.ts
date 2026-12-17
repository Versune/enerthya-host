import { randomUUID } from "node:crypto";
import { getDb, listenToChannel, notifyChannel } from "@enerthya/db";
import { acquireListenerSlot } from "@/lib/listener-cap";
import { detectRuntimes, localRuntimeSocket } from "@/lib/runtime";

/** What one probe of this machine reports; the row shows it as-is. */
export type LocalRuntimeProbe = {
  runtime: "docker" | "podman" | null;
  version: string | null;
  socketPath: string | null;
  error: string | null;
};

const NO_RUNTIME = "No container runtime is usable on this machine.";

/** The panel's own reading; only a host that exposes its socket to the panel answers here. */
async function probeFromPanel(): Promise<LocalRuntimeProbe> {
  const report = await detectRuntimes();
  const runtime = report.recommended;
  const entry = report.runtimes.find((candidate) => candidate.name === runtime) ?? null;
  return {
    runtime,
    version: entry?.version ?? null,
    socketPath: await localRuntimeSocket(runtime),
    error: runtime ? null : (entry?.reason ?? NO_RUNTIME),
  };
}

/** The worker's reading; null when no worker answers before the timeout. */
async function askWorker(timeoutMs: number): Promise<LocalRuntimeProbe | null> {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  const release = acquireListenerSlot();
  if (!release) return null;
  const db = getDb();
  const requestId = randomUUID();

  try {
    return await new Promise<LocalRuntimeProbe | null>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let listener: ReturnType<typeof listenToChannel> | null = null;

      const finish = (probe: LocalRuntimeProbe | null) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        const close = listener?.close() ?? Promise.resolve();
        void close.then(() => resolve(probe));
      };

      listener = listenToChannel(url, "runtime_probe", (payload) => {
        try {
          const message = JSON.parse(payload) as { id?: string; probe?: LocalRuntimeProbe };
          if (message.id !== requestId) return;
          if (message.probe && typeof message.probe === "object") finish(message.probe);
        } catch {
          // Not one of our messages.
        }
      });

      timer = setTimeout(() => finish(null), timeoutMs);
      void listener.ready
        .then(() => notifyChannel(db, "runtime_probe_request", JSON.stringify({ id: requestId })))
        .catch(() => finish(null));
    });
  } finally {
    release();
  }
}

/**
 * One probe of the machine this install runs on.
 *
 * A checkout where the panel sees the runtime itself answers from the panel.
 * The installed stack is the other case: the socket belongs to the worker
 * container, so the panel asks the worker over a Postgres channel; only when
 * no worker answers (a dev server without the worker, or an install without
 * the runtime profile) does the panel's own reading stand.
 */
export async function probeLocalRuntime({
  workerTimeoutMs = 3_000,
}: {
  workerTimeoutMs?: number;
} = {}): Promise<LocalRuntimeProbe> {
  const fromPanel = await probeFromPanel();
  if (fromPanel.runtime) return fromPanel;
  const fromWorker = await askWorker(workerTimeoutMs);
  return fromWorker ?? fromPanel;
}
