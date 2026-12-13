import { publishRoutes } from "@enerthya/core/proxy";
import {
  type ChannelListener,
  getDb,
  listenToChannel,
  selectDomainRoutes,
  withAdvisoryLock,
} from "@enerthya/db";
import { logger } from "./log";

/**
 * The panel cannot reach Caddy (its admin endpoint lives on the proxy's
 * loopback), so a domain added or removed sends a notification and the worker
 * republishes. The same code runs on boot: a Caddy that restarted empty is
 * repaired without waiting for the next deployment.
 *
 * Returns false when another publish held the lock and this one did not run.
 */
export async function publishAllRoutes(): Promise<boolean> {
  const adminUrl = process.env.CADDY_ADMIN_URL;
  if (!adminUrl) return true;
  const result = await withAdvisoryLock(
    getDb(),
    "proxy:routes",
    async () => publishRoutes(adminUrl, await selectDomainRoutes(getDb())),
    { waitMs: 60_000 },
  );
  if (!result.locked) logger.warn("route publish skipped: another publish is running");
  return result.locked;
}

export function startProxyServer(databaseUrl: string): ChannelListener {
  const listener = listenToChannel(databaseUrl, "proxy_publish", () => {
    void publishAllRoutes().catch((error) =>
      logger.warn({ error: (error as Error).message }, "route publish failed"),
    );
  });
  void listener.ready.then(() =>
    publishAllRoutes().catch((error) =>
      logger.warn({ error: (error as Error).message }, "initial route publish failed"),
    ),
  );
  return listener;
}
