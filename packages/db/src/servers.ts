import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Database } from "./client";
import { applications, deployments, domains, servers } from "./schema";

/**
 * Server queries live in the db package so the web app never imports
 * drizzle-orm directly: two copies of the ORM produce two incompatible
 * SQL types in a pnpm workspace.
 */

export const SERVER_SUMMARY = {
  id: servers.id,
  name: servers.name,
  host: servers.host,
  port: servers.port,
  username: servers.username,
  isLocal: servers.isLocal,
  status: servers.status,
  dockerVersion: servers.dockerVersion,
  runtime: servers.runtime,
  socketPath: servers.socketPath,
  lastProbeAt: servers.lastProbeAt,
  lastProbeError: servers.lastProbeError,
  hostKeyFingerprint: servers.hostKeyFingerprint,
  lastSeenAt: servers.lastSeenAt,
  servesDomains: servers.servesDomains,
  proxyInstalled: servers.proxyInstalled,
  proxySeenAt: servers.proxySeenAt,
  proxyError: servers.proxyError,
};

export type ServerSummary = {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  isLocal: boolean;
  status: "pending" | "ready" | "unreachable";
  dockerVersion: string | null;
  runtime: string | null;
  socketPath: string | null;
  lastProbeAt: Date | null;
  lastProbeError: string | null;
  hostKeyFingerprint: string | null;
  lastSeenAt: Date | null;
  /** A remote server whose ports 80 and 443 the proxy may use. */
  servesDomains: boolean;
  /** True until the proxy is seen to be gone, also after it was turned off. */
  proxyInstalled: boolean;
  proxySeenAt: Date | null;
  proxyError: string | null;
};

export function selectServers(db: Database, organizationId: string): Promise<ServerSummary[]> {
  return db
    .select(SERVER_SUMMARY)
    .from(servers)
    .where(eq(servers.organizationId, organizationId))
    .orderBy(asc(servers.createdAt));
}

export async function hasServers(db: Database, organizationId: string): Promise<boolean> {
  const rows = await db
    .select({ id: servers.id })
    .from(servers)
    .where(eq(servers.organizationId, organizationId))
    .limit(1);
  return rows.length > 0;
}

/**
 * Whether the organization already owns the row for the machine this panel
 * runs on. `hasServers` is not the same question: an organization whose first
 * server is remote has rows and still needs its local one.
 */
export async function hasLocalServer(db: Database, organizationId: string): Promise<boolean> {
  const rows = await db
    .select({ id: servers.id })
    .from(servers)
    .where(and(eq(servers.organizationId, organizationId), eq(servers.isLocal, true)))
    .limit(1);
  return rows.length > 0;
}

export async function insertServer(
  db: Database,
  values: typeof servers.$inferInsert,
): Promise<ServerSummary> {
  const [row] = await db.insert(servers).values(values).returning(SERVER_SUMMARY);
  if (!row) throw new Error("The server could not be stored");
  return row;
}

/**
 * Inserts the local row without racing another page load. `on conflict do
 * nothing` covers the organization/name index too: an operator who named a
 * remote server "This machine" gets no duplicate, not a 500 on the page.
 */
export async function insertServerIfMissing(
  db: Database,
  values: typeof servers.$inferInsert,
): Promise<ServerSummary | null> {
  const [row] = await db
    .insert(servers)
    .values(values)
    .onConflictDoNothing()
    .returning(SERVER_SUMMARY);
  return row ?? null;
}

export type DeployServer = {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  isLocal: boolean;
  status: "pending" | "ready" | "unreachable";
  runtime: string | null;
  socketPath: string | null;
  lastProbeAt: Date | null;
  dockerVersion: string | null;
  hostKeyFingerprint: string | null;
  servesDomains: boolean;
  /** Decrypted by the worker for this connection only; never leaves it. */
  privateKeyEncrypted: string | null;
};

/** What it takes to open the SSH connection of a server that is not this machine. */
export type RemoteServer = Pick<
  DeployServer,
  | "id"
  | "name"
  | "host"
  | "port"
  | "username"
  | "runtime"
  | "socketPath"
  | "hostKeyFingerprint"
  | "privateKeyEncrypted"
>;

const remoteServer = {
  id: servers.id,
  name: servers.name,
  host: servers.host,
  port: servers.port,
  username: servers.username,
  runtime: servers.runtime,
  socketPath: servers.socketPath,
  hostKeyFingerprint: servers.hostKeyFingerprint,
  privateKeyEncrypted: servers.privateKeyEncrypted,
};

/** A deployment made before it recorded its server ran where its application is. */
const placedOn = sql`coalesce(${deployments.serverId}, ${applications.serverId})`;

/** The server a deployed container runs on; null when it is this machine. */
export async function selectContainerServer(
  db: Database,
  containerId: string,
): Promise<RemoteServer | null> {
  const [row] = await db
    .select(remoteServer)
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .innerJoin(servers, eq(servers.id, placedOn))
    .where(and(eq(deployments.containerId, containerId), eq(servers.isLocal, false)))
    .limit(1);
  return row ?? null;
}

/**
 * Every host that may hold an application's containers: where it is placed and
 * where its deployments were. This machine is null, and it is always in the
 * list, because a server that was removed left its rows pointing here.
 */
export async function selectApplicationServers(
  db: Database,
  applicationId: string,
): Promise<(RemoteServer | null)[]> {
  const rows = await db
    .selectDistinctOn([servers.id], remoteServer)
    .from(applications)
    .leftJoin(deployments, eq(deployments.applicationId, applications.id))
    .innerJoin(servers, or(eq(servers.id, applications.serverId), eq(servers.id, placedOn)))
    .where(and(eq(applications.id, applicationId), eq(servers.isLocal, false)));
  return [null, ...rows];
}

/**
 * What the worker needs to open a deployment's transport. Like the two
 * above it reads the encrypted key; only code that opens the connection imports
 * them, and no API route returns the row.
 */
export async function selectDeployServer(db: Database, id: string): Promise<DeployServer | null> {
  const [row] = await db
    .select({
      id: servers.id,
      name: servers.name,
      host: servers.host,
      port: servers.port,
      username: servers.username,
      isLocal: servers.isLocal,
      status: servers.status,
      runtime: servers.runtime,
      socketPath: servers.socketPath,
      lastProbeAt: servers.lastProbeAt,
      dockerVersion: servers.dockerVersion,
      hostKeyFingerprint: servers.hostKeyFingerprint,
      servesDomains: servers.servesDomains,
      privateKeyEncrypted: servers.privateKeyEncrypted,
    })
    .from(servers)
    .where(eq(servers.id, id))
    .limit(1);
  return row ?? null;
}

export type ProxyServer = RemoteServer & { name: string; servesDomains: boolean };

const proxyServer = { ...remoteServer, name: servers.name, servesDomains: servers.servesDomains };

/** The remote servers with a proxy to keep, and those with one left to remove. */
export function selectProxyServers(db: Database): Promise<ProxyServer[]> {
  return db
    .select(proxyServer)
    .from(servers)
    .where(and(eq(servers.isLocal, false), eq(servers.proxyInstalled, true)));
}

/** Remote servers whose last probe answered; the orphan sweep visits each. */
export function selectReadyRemoteServers(db: Database): Promise<RemoteServer[]> {
  return db
    .select(remoteServer)
    .from(servers)
    .where(and(eq(servers.isLocal, false), eq(servers.status, "ready")));
}

/** One of them, read again under its lock: an admin may have turned it off meanwhile. */
export async function selectProxyServer(db: Database, id: string): Promise<ProxyServer | null> {
  const [row] = await db
    .select(proxyServer)
    .from(servers)
    .where(and(eq(servers.id, id), eq(servers.isLocal, false)))
    .limit(1);
  return row ?? null;
}

export async function recordProxyState(
  db: Database,
  id: string,
  state: { proxyInstalled?: boolean; proxySeenAt?: Date | null; proxyError: string | null },
): Promise<void> {
  await db.update(servers).set(state).where(eq(servers.id, id));
}

/** Domains of the applications placed on a server. */
export async function countServerDomains(db: Database, id: string): Promise<number> {
  const rows = await db
    .select({ id: domains.id })
    .from(domains)
    .innerJoin(applications, eq(domains.applicationId, applications.id))
    .where(eq(applications.serverId, id));
  return rows.length;
}

/** The server an application is placed on, as the deploy path sees it. */
export async function selectApplicationServer(
  db: Database,
  applicationId: string,
): Promise<DeployServer | null> {
  const [row] = await db
    .select({ serverId: applications.serverId })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .limit(1);
  return row?.serverId ? selectDeployServer(db, row.serverId) : null;
}

export async function removeServer(
  db: Database,
  organizationId: string,
  id: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [server] = await tx
      .select({ id: servers.id })
      .from(servers)
      .where(and(eq(servers.id, id), eq(servers.organizationId, organizationId)));
    if (!server) return false;
    // The delete sets server_id to null, which reads as "this machine": a
    // deployment left `running` would hand its remote port to the local proxy.
    // A deployment without its own server_id ran where its application points.
    await tx
      .update(deployments)
      .set({ status: "failed", error: "Its server was removed.", finishedAt: new Date() })
      .where(
        and(
          eq(deployments.status, "running"),
          or(
            eq(deployments.serverId, id),
            and(
              isNull(deployments.serverId),
              inArray(
                deployments.applicationId,
                tx
                  .select({ id: applications.id })
                  .from(applications)
                  .where(eq(applications.serverId, id)),
              ),
            ),
          ),
        ),
      );
    await tx.delete(servers).where(eq(servers.id, id));
    return true;
  });
}

export function findServer(db: Database, organizationId: string, id: string) {
  return db
    .select()
    .from(servers)
    .where(and(eq(servers.id, id), eq(servers.organizationId, organizationId)))
    .limit(1)
    .then((rows) => rows[0] ?? null);
}

export async function patchServer(
  db: Database,
  id: string,
  patch: Partial<typeof servers.$inferInsert>,
): Promise<ServerSummary | null> {
  const [row] = await db
    .update(servers)
    .set(patch)
    .where(eq(servers.id, id))
    .returning(SERVER_SUMMARY);
  return row ?? null;
}

/**
 * Writes to every organization's row for the machine the panel runs on. The
 * local row exists once per organization; the worker keeps them all in step
 * with the runtime it actually reaches.
 */
export async function patchLocalServers(
  db: Database,
  patch: Partial<typeof servers.$inferInsert>,
): Promise<number> {
  const rows = await db
    .update(servers)
    .set(patch)
    .where(eq(servers.isLocal, true))
    .returning({ id: servers.id });
  return rows.length;
}
