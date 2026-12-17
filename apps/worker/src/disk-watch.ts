import { parseRemoteHostStats, REMOTE_HOST_STATS_COMMAND } from "@enerthya/core/host-stats";
import { runServerCommand } from "@enerthya/core/transport";
import { getDb, selectReadyRemoteServers } from "@enerthya/db";
import { collectHostStats } from "./host-stats-server";
import { logger } from "./log";
import { notifyDiskHigh, notifyDiskRecovery } from "./notify";
import { serverTransport } from "./server-runtime";

/** Each check is patient: free space changes by the hour, not by the second. */
export const DISK_WATCH_INTERVAL_MS = 5 * 60_000;
export const DISK_HIGH = 90;
export const DISK_FINE = 85;

const gib = (bytes: number) => Math.round((bytes / 1024 ** 3) * 10) / 10;

export function diskVerdict(percent: number): boolean | null {
  if (!Number.isFinite(percent) || percent <= 0) return null;
  if (percent >= DISK_HIGH) return true;
  return percent <= DISK_FINE ? false : null;
}

type DiskTarget = { key: string; name: string; serverId?: string };

const states = new Map<string, boolean>();

async function checkTarget(
  target: DiskTarget,
  read: () => Promise<{
    diskPercent: number;
    diskUsed: number;
    diskTotal: number;
  } | null>,
): Promise<void> {
  try {
    const sample = await read();
    if (!sample) return;
    const high = diskVerdict(sample.diskPercent);
    if (high === null) return;
    const previous = states.get(target.key);
    if (high === previous) return;
    states.set(target.key, high);
    if (high) {
      const detail = `Its disk is ${sample.diskPercent}% full: ${gib(sample.diskUsed)} GB used of ${gib(sample.diskTotal)} GB. Remove unused images or files, or grow the disk.`;
      await notifyDiskHigh({ serverId: target.serverId, name: target.name }, detail);
    } else if (previous === true) {
      await notifyDiskRecovery(target.key);
    }
  } catch (error) {
    logger.debug(
      { target: target.name, error: error instanceof Error ? error.message : String(error) },
      "could not read disk usage",
    );
  }
}

/** Checks the host the worker runs on and every ready remote server. */
export async function watchDisks(): Promise<void> {
  const db = getDb();
  const local: DiskTarget = { key: "host", name: "this server" };
  const remote = await selectReadyRemoteServers(db).catch(() => []);
  const work: Promise<void>[] = [
    checkTarget(local, async () => collectHostStats()),
    ...remote.map((server) => {
      const target: DiskTarget = { key: server.id, name: server.name, serverId: server.id };
      return checkTarget(target, async () =>
        parseRemoteHostStats(
          await runServerCommand(serverTransport(server), REMOTE_HOST_STATS_COMMAND),
        ),
      );
    }),
  ];
  await Promise.all(work);
}

export function startDiskWatch(intervalMs = DISK_WATCH_INTERVAL_MS): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await watchDisks();
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "disk watch failed",
      );
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(() => void run(), intervalMs).unref();
}
