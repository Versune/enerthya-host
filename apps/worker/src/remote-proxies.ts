import { ADMIN_ORIGIN, publishRoutes } from "@enerthya/core/proxy";
import {
  ensureProxyContainer,
  explainProxyError,
  PROXY_CONTAINER,
  removeProxyContainer,
} from "@enerthya/core/proxy-container";
import { connectServerRuntime, openHealthcheckTunnel } from "@enerthya/core/transport";
import {
  type ChannelListener,
  getDb,
  listenToChannel,
  type ProxyServer,
  recordProxyState,
  selectDomainRoutes,
  selectProxyServer,
  selectProxyServers,
  updateDeploymentPorts,
  withAdvisoryLock,
} from "@enerthya/db";
import { logger } from "./log";
import { observePublishedPorts } from "./observed-ports";
import { serverTransport } from "./server-runtime";

const ADMIN_PORT = Number(new URL(ADMIN_ORIGIN).port);
/** Short: after a reboot over there, this is how long its domains stay away. */
const INTERVAL_MS = 30_000;
/** A proxy that was just created takes a moment to open its admin endpoint. */
const START_TIMEOUT_MS = 30_000;

async function remoteRuntime(server: ProxyServer) {
  const runtime = await connectServerRuntime(serverTransport(server));
  if (!runtime) throw new Error(`The container daemon on ${server.host} did not answer.`);
  return runtime;
}

/** Waits until something answers over there; a refused connection is not that. */
async function waitForAdmin(url: string): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  for (;;) {
    try {
      // Any answer will do: a refusal also comes from a Caddy that is up.
      await fetch(url, { signal: AbortSignal.timeout(5_000) });
      return;
    } catch {
      if (Date.now() >= deadline) {
        throw new Error("The proxy was started on this server but does not answer.");
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

/** The whole pass for one server. The caller holds its lock. */
async function bringUpToDate(server: ProxyServer): Promise<void> {
  const db = getDb();
  const { client } = await remoteRuntime(server);

  if (!server.servesDomains) {
    await removeProxyContainer(client, server.id);
    await recordProxyState(db, server.id, {
      proxyInstalled: false,
      proxySeenAt: null,
      proxyError: null,
    });
    logger.info({ server: server.name }, "the proxy was removed from a server");
    return;
  }

  await ensureProxyContainer(client, server.id);
  // The runtime gives a container another port when it restarts. Read first, so
  // the routes below never send a domain to whatever took the old one.
  await updateDeploymentPorts(db, (await observePublishedPorts(client)).deployments);

  const tunnel = await openHealthcheckTunnel(serverTransport(server), ADMIN_PORT);
  try {
    await waitForAdmin(tunnel.url);
    // Sent every time: Caddy ignores a document it already runs, and one that
    // restarted without its routes gets them back.
    await publishRoutes(tunnel.url, await selectDomainRoutes(db, server.id), {
      origin: ADMIN_ORIGIN,
      holdPorts: true,
    });
  } finally {
    await tunnel.close();
  }
  await recordProxyState(db, server.id, { proxySeenAt: new Date(), proxyError: null });
}

/**
 * Makes one server serve exactly the domains it should, or stop. Throws with
 * the reason, which is also kept on the server for the panel to show.
 */
export async function publishServerRoutes(serverId: string): Promise<void> {
  const db = getDb();
  const result = await withAdvisoryLock(
    db,
    `proxy:routes:${serverId}`,
    async () => {
      const server = await selectProxyServer(db, serverId);
      if (!server) return;
      try {
        await bringUpToDate(server);
      } catch (error) {
        const reason = explainProxyError(error instanceof Error ? error.message : String(error));
        await recordProxyState(db, serverId, { proxyError: reason }).catch(() => undefined);
        throw new Error(reason);
      }
    },
    { waitMs: 60_000 },
  );
  if (!result.locked) throw new Error("another route publish is still running");
}

/** Every remote proxy, side by side: a server that is down delays only itself. */
export async function updateRemoteProxies(): Promise<void> {
  const servers = await selectProxyServers(getDb());
  await Promise.all(
    servers.map((server) =>
      publishServerRoutes(server.id).catch((error: unknown) =>
        logger.warn(
          { server: server.name, error: error instanceof Error ? error.message : String(error) },
          "the proxy of a server is not up to date",
        ),
      ),
    ),
  );
}

let running = false;
let again = false;

/**
 * Runs a pass now. One asked for during another runs after it: the first may
 * have read the domains before the change it is about.
 */
export function requestRemoteProxyUpdate(): void {
  if (running) {
    again = true;
    return;
  }
  running = true;
  void updateRemoteProxies()
    .catch((error: unknown) =>
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "could not update the proxies of the remote servers",
      ),
    )
    .finally(() => {
      running = false;
      if (!again) return;
      again = false;
      requestRemoteProxyUpdate();
    });
}

export function startRemoteProxies(databaseUrl: string): ChannelListener {
  requestRemoteProxyUpdate();
  setInterval(() => {
    // The timer never queues behind a slow pass; a change does.
    if (!running) requestRemoteProxyUpdate();
  }, INTERVAL_MS).unref();
  return listenToChannel(databaseUrl, "server_proxy", () => requestRemoteProxyUpdate());
}

/** Reaches the proxy of a server from here, on both of its public ports. */
export async function openProxyPorts(
  serverId: string,
): Promise<{ http: number; https: number; close: () => Promise<void> } | null> {
  const server = await selectProxyServer(getDb(), serverId);
  if (!server?.servesDomains) return null;
  const transport = serverTransport(server);
  const http = await openHealthcheckTunnel(transport, 80);
  try {
    const https = await openHealthcheckTunnel(transport, 443);
    return {
      http: Number(new URL(http.url).port),
      https: Number(new URL(https.url).port),
      close: async () => {
        await Promise.all([http.close(), https.close()]);
      },
    };
  } catch (error) {
    await http.close();
    throw error;
  }
}

/** The recent log of a server's proxy, where a certificate refusal is written. */
export async function remoteProxyLog(serverId: string): Promise<string> {
  const server = await selectProxyServer(getDb(), serverId);
  if (!server) return "";
  const { client } = await remoteRuntime(server);
  const log = await client.getContainer(PROXY_CONTAINER).logs({
    stdout: true,
    stderr: true,
    tail: 1000,
    since: Math.floor(Date.now() / 1000) - 3600,
  });
  return log.toString("utf8");
}
