import { decryptSecret } from "@enerthya/core/crypto";
import {
  listApplicationContainers,
  missingRuntimeMessage,
  type RuntimeConnection,
  removeApplicationVolumes,
  stopAndRemove,
} from "@enerthya/core/runtime";
import { connectServerRuntime, type ServerTarget } from "@enerthya/core/transport";
import {
  getDb,
  type RemoteServer,
  selectApplicationServers,
  selectContainerServer,
  selectDeployServer,
} from "@enerthya/db";
import { removeImages } from "./image-cleanup";

/** The transport target for a remote server row. The key stays in memory. */
export function serverTransport(server: RemoteServer): ServerTarget {
  return {
    id: server.id,
    host: server.host,
    port: server.port,
    username: server.username,
    privateKey: server.privateKeyEncrypted ? decryptSecret(server.privateKeyEncrypted) : "",
    expectedHostKey: server.hostKeyFingerprint,
    socketPath: server.socketPath,
    runtime: server.runtime,
  };
}

/** The runtime of one host; null stands for this machine. */
export async function connectHost(server: RemoteServer | null): Promise<RuntimeConnection> {
  const runtime = await connectServerRuntime(server ? serverTransport(server) : null);
  if (!runtime) throw new Error(missingRuntimeMessage());
  return runtime;
}

/** The runtime that holds a deployed container, wherever it was placed. */
export async function connectContainerHost(containerId: string): Promise<RuntimeConnection> {
  return connectHost(await selectContainerServer(getDb(), containerId));
}

/**
 * The runtime of a row that records its server, such as a managed database.
 * Null is this machine. A server that was removed is refused rather than read
 * as this machine, where the container is not.
 */
export async function connectServerById(serverId: string | null): Promise<RuntimeConnection> {
  if (!serverId) return connectHost(null);
  const server = await selectDeployServer(getDb(), serverId);
  if (!server) throw new Error("The server this database runs on no longer exists.");
  return connectHost(server.isLocal ? null : server);
}

/**
 * Removes an application's containers and images on one host. Volumes stay
 * unless they were asked for; the names of those still in use are returned.
 */
export async function removeApplicationFrom(
  server: RemoteServer | null,
  applicationId: string,
  { deleteData = false }: { deleteData?: boolean } = {},
): Promise<string[]> {
  const { client } = await connectHost(server);
  for (const container of await listApplicationContainers(client, applicationId)) {
    await stopAndRemove(client, container.id);
  }
  await removeImages(client, applicationId, { keep: 0 });
  return deleteData ? removeApplicationVolumes(client, applicationId) : [];
}

/**
 * The same on every host the application ran on. It throws when one does not
 * answer: its containers may still run, so the caller keeps the row that names
 * them.
 */
export async function removeApplicationEverywhere(
  applicationId: string,
  options: { deleteData?: boolean } = {},
): Promise<string[]> {
  const inUse: string[] = [];
  for (const server of await selectApplicationServers(getDb(), applicationId)) {
    inUse.push(...(await removeApplicationFrom(server, applicationId, options)));
  }
  return inUse;
}
