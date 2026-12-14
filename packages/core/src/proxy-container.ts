import type Docker from "dockerode";
import { ADMIN_LISTEN, ADMIN_ORIGIN } from "./proxy";
import { imageExists, logConfig, pullImage } from "./runtime";

/**
 * The reverse proxy of a server that is not this one. On this machine it is a
 * Compose service; over there the worker creates the same container through the
 * Docker API, so nothing is installed outside containers and volumes.
 */

export const PROXY_CONTAINER = "enerthya-proxy";
const PROXY_IMAGE = "caddy:2-alpine";
/** The certificates. They outlive the container: Let's Encrypt limits new ones. */
const PROXY_VOLUME = "enerthya-caddy-data";
const OWNER_LABEL = "enerthya.proxy";

/** The same bootstrap as the proxy service in docker/compose.yml. */
const BOOTSTRAP = `printf '{\\n\\tadmin ${ADMIN_LISTEN} {\\n\\t\\torigins ${ADMIN_ORIGIN}\\n\\t}\\n}\\n' > /tmp/Caddyfile && exec caddy run --config /tmp/Caddyfile`;

async function findProxy(client: Docker): Promise<Docker.ContainerInspectInfo | null> {
  try {
    return await client.getContainer(PROXY_CONTAINER).inspect();
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 404) return null;
    throw error;
  }
}

function assertOurs(info: Docker.ContainerInspectInfo, serverId: string): void {
  if (info.Config.Labels?.[OWNER_LABEL] === serverId) return;
  throw new Error(
    `Another container named ${PROXY_CONTAINER} is on this server, and it belongs to another install or to another entry of the same machine. Only one can serve its domains.`,
  );
}

/** Starts the proxy of this server unless it runs already. Never adopts a stranger. */
export async function ensureProxyContainer(client: Docker, serverId: string): Promise<void> {
  const existing = await findProxy(client);
  if (existing) {
    assertOurs(existing, serverId);
    if (existing.State.Running) return;
    await client.getContainer(existing.Id).remove({ force: true });
  }
  if (!(await imageExists(client, PROXY_IMAGE))) await pullImage(client, PROXY_IMAGE);
  // Host networking is why this does not go through `createAndStart`: that one
  // also runs what tenants deploy, and must not know how to do this.
  const container = await client.createContainer({
    name: PROXY_CONTAINER,
    Image: PROXY_IMAGE,
    Labels: { "enerthya.managed": "true", [OWNER_LABEL]: serverId },
    Cmd: ["sh", "-c", BOOTSTRAP],
    HostConfig: {
      NetworkMode: "host",
      Binds: [`${PROXY_VOLUME}:/data`],
      RestartPolicy: { Name: "unless-stopped" },
      LogConfig: logConfig(),
    },
  });
  await container.start();
}

/** Stops serving. The certificates stay in their volume for the next time. */
export async function removeProxyContainer(client: Docker, serverId: string): Promise<void> {
  const existing = await findProxy(client);
  if (existing?.Config.Labels?.[OWNER_LABEL] !== serverId) return;
  await client.getContainer(existing.Id).remove({ force: true });
}

/** Caddy's refusal of a document, in words about the server it runs on. */
export function explainProxyError(message: string): string {
  const port = message.match(/listening on [^\s]*?:(\d+): .*address already in use/)?.[1];
  return port
    ? `Port ${port} is already in use on this server. The proxy needs 80 and 443; stop what uses them, and it starts by itself.`
    : message;
}
