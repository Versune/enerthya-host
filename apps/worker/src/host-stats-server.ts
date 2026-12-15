import {
  parseRemoteHostStats,
  REMOTE_HOST_STATS_COMMAND,
  readHostStats,
} from "@enerthya/core/host-stats";
import { runServerCommand } from "@enerthya/core/transport";
import {
  type ChannelListener,
  getDb,
  listenToChannel,
  notifyChannel,
  selectDeployServer,
} from "@enerthya/db";
import si from "systeminformation";
import { logger } from "./log";
import { serverTransport } from "./server-runtime";

/** One reading of the machine the worker runs on. */
export async function collectHostStats() {
  const [load, memory, disks, time, cpu, os] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    si.fsSize(),
    si.time(),
    si.cpu(),
    si.osInfo(),
  ]);

  // The root filesystem is the one an operator means; containers have several.
  const root = disks.find((disk) => disk.mount === "/") ?? disks[0];

  return readHostStats({
    load: { currentLoad: load.currentLoad ?? null, avgLoad: load.avgLoad ?? null },
    memory: { total: memory.total, used: memory.active || memory.used },
    disk: { size: root?.size ?? 0, used: root?.used ?? 0 },
    uptimeSeconds: time.uptime,
    cores: cpu.cores,
    platform: `${os.distro} ${os.release}`.trim() || os.platform,
  });
}

/** One reading of a server: this machine, or a remote one over SSH. */
async function collectServerStats(serverId: string | undefined) {
  const server = serverId ? await selectDeployServer(getDb(), serverId) : null;
  if (serverId && !server) throw new Error("That server no longer exists.");
  if (!server || server.isLocal) return collectHostStats();
  return parseRemoteHostStats(
    await runServerCommand(serverTransport(server), REMOTE_HOST_STATS_COMMAND),
  );
}

/** A bare string is this machine; `{ id, serverId }` names a server. */
function parseRequest(payload: string): { id: string; serverId?: string } {
  try {
    const message = JSON.parse(payload) as { id?: unknown; serverId?: unknown };
    if (typeof message.id === "string") {
      return {
        id: message.id,
        serverId: typeof message.serverId === "string" ? message.serverId : undefined,
      };
    }
  } catch {
    // An old panel sends the id alone.
  }
  return { id: payload };
}

/**
 * Answers one `host_stats_request` with one sample on `host_stats`. On demand,
 * like the container sample: an idle panel costs the machine nothing.
 */
export function startHostStatsServer(databaseUrl: string): ChannelListener {
  const db = getDb();

  return listenToChannel(databaseUrl, "host_stats_request", (payload) => {
    const { id: requestId, serverId } = parseRequest(payload);
    void (async () => {
      try {
        const sample = await collectServerStats(serverId);
        await notifyChannel(db, "host_stats", JSON.stringify({ id: requestId, ...sample }));
      } catch (error) {
        logger.error({ err: (error as Error).message }, "host stats failed");
        await notifyChannel(
          db,
          "host_stats",
          JSON.stringify({
            id: requestId,
            error: error instanceof Error ? error.message : "Could not read this machine.",
          }),
        );
      }
    })();
  });
}
