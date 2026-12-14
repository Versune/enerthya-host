import {
  type ContainerLook,
  isFailing,
  isMemoryHigh,
  LOOKS_TO_BELIEVE,
  MEMORY_WINDOW_MS,
} from "@enerthya/core/container-health";
import { type RuntimeConnection, whyContainerStopped } from "@enerthya/core/runtime";
import {
  getDb,
  type MemoryWindow,
  selectHostMemory,
  selectInFlightApplicationIds,
  selectMemoryWindows,
  selectServingContainers,
} from "@enerthya/db";
import { logger } from "./log";
import {
  notifyApplicationDown,
  notifyApplicationRecovery,
  notifyMemoryHigh,
  notifyMemoryRecovery,
} from "./notify";
import { connectContainerHost } from "./server-runtime";

const INTERVAL_MS = 60_000;
/** A failure that lasts is offered again this often; the notice itself is daily. */
const ASK_AGAIN_MS = 3_600_000;

type Watched = {
  containerId: string;
  looks: ContainerLook[];
  /** What was last said about it; null until it is known. */
  failing: boolean | null;
  saidAt: number;
};
type Client = RuntimeConnection["client"];

const watched = new Map<string, Watched>();

async function look(client: Client, containerId: string): Promise<ContainerLook> {
  try {
    const { State, RestartCount } = await client.getContainer(containerId).inspect();
    return { up: State.Running && !State.Restarting, restartCount: RestartCount, gone: false };
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode !== 404) throw error;
    return { up: false, restartCount: 0, gone: true };
  }
}

async function describeStop(
  client: Client,
  containerId: string,
  last: ContainerLook,
): Promise<string> {
  if (last.gone) return "Its container no longer exists on the server. Deploy it again.";
  const stop = await whyContainerStopped(client, containerId).catch(() => null);
  if (stop?.outOfMemory) {
    return "It ran out of memory. Raise its limit in the application's settings.";
  }
  const code = stop?.exitCode;
  const cause = typeof code === "number" ? ` The last exit code was ${code}.` : "";
  return last.restartCount > 0
    ? `It keeps stopping, and was started again ${last.restartCount} times.${cause}`
    : `Its container is stopped, and nothing starts it again.${cause}`;
}

/**
 * Looks at the container that serves each application. A server that does not
 * answer says nothing about its applications, so it adds no look.
 */
export async function watchContainers(now = Date.now()): Promise<void> {
  const db = getDb();
  const [serving, deploying] = await Promise.all([
    selectServingContainers(db),
    selectInFlightApplicationIds(db),
  ]);
  const known = new Set(serving.map((entry) => entry.applicationId));
  for (const id of watched.keys()) if (!known.has(id)) watched.delete(id);

  await Promise.all(
    serving.map(async ({ applicationId, applicationName, containerId }) => {
      // Being replaced is not a failure, and neither is the new one starting.
      if (deploying.has(applicationId)) {
        watched.delete(applicationId);
        return;
      }
      let entry = watched.get(applicationId);
      if (entry?.containerId !== containerId) {
        entry = { containerId, looks: [], failing: null, saidAt: 0 };
        watched.set(applicationId, entry);
      }
      try {
        const { client } = await connectContainerHost(containerId);
        const seen = await look(client, containerId);
        entry.looks = [...entry.looks, seen].slice(-LOOKS_TO_BELIEVE - 1);
        const failing = isFailing(entry.looks);
        if (failing === null) return;
        if (failing === entry.failing && (!failing || now - entry.saidAt < ASK_AGAIN_MS)) return;
        entry.failing = failing;
        entry.saidAt = now;
        const application = { id: applicationId, name: applicationName };
        if (failing) {
          await notifyApplicationDown(application, await describeStop(client, containerId, seen));
        } else {
          await notifyApplicationRecovery(applicationId);
        }
      } catch (error) {
        logger.debug(
          { applicationId, error: error instanceof Error ? error.message : String(error) },
          "could not look at an application",
        );
      }
    }),
  );
}

const MEGABYTE = 1024 ** 2;

const memoryDetail = (window: MemoryWindow, advice: string) =>
  `It has used more than 90% of its memory for ten minutes: ${Math.round(window.used / MEGABYTE)} of ${Math.round(window.limit / MEGABYTE)} MB. ${advice}`;

/** What was last decided for each target, so a recovery is recorded once. */
const memoryFine = new Set<string>();

/** Reads the samples the metric recorder stores; it measures nothing itself. */
export async function watchMemory(now = new Date()): Promise<void> {
  const db = getDb();
  const since = new Date(now.getTime() - MEMORY_WINDOW_MS);
  const [applications, host] = await Promise.all([
    selectMemoryWindows(db, since),
    selectHostMemory(db, since),
  ]);

  for (const { applicationId, applicationName, ...window } of applications) {
    const high = isMemoryHigh(window);
    if (high) {
      memoryFine.delete(applicationId);
      await notifyMemoryHigh(
        { id: applicationId, name: applicationName },
        memoryDetail(
          window,
          "At the limit the system stops it. Raise the limit in the application's settings, or look for what is using it.",
        ),
      );
    } else if (high === false && !memoryFine.has(applicationId)) {
      memoryFine.add(applicationId);
      await notifyMemoryRecovery(applicationId);
    }
  }

  if (!host) return;
  const high = isMemoryHigh(host);
  if (high) {
    memoryFine.delete("host");
    await notifyMemoryHigh(
      "host",
      memoryDetail(host, "When none is left, the system stops a program of its choice."),
    );
  } else if (high === false && !memoryFine.has("host")) {
    memoryFine.add("host");
    await notifyMemoryRecovery("host");
  }
}

export function startApplicationWatch(): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const results = await Promise.allSettled([watchContainers(), watchMemory()]);
      for (const result of results) {
        if (result.status === "fulfilled") continue;
        const { reason } = result;
        logger.warn(
          { error: reason instanceof Error ? reason.message : String(reason) },
          "could not watch the applications",
        );
      }
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(() => void run(), INTERVAL_MS).unref();
}
