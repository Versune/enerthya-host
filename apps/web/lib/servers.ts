import { randomUUID } from "node:crypto";
import os from "node:os";
import { decryptSecret, encryptSecret, probeServer } from "@enerthya/core";
import {
  countServerDatabases,
  countServerDomains,
  findServer,
  getDb,
  hasLocalServer,
  insertServer,
  insertServerIfMissing,
  notifyChannel,
  patchServer,
  removeServer,
  type ServerSummary,
  selectServers,
} from "@enerthya/db";
import { detectRuntimes, localRuntimeSocket } from "@/lib/runtime";

export type ServerRow = ServerSummary;

/** A request the panel understood and will not do; the message says why. */
export class ServerRefusal extends Error {}

export function listServers(organizationId: string): Promise<ServerRow[]> {
  return selectServers(getDb(), organizationId);
}

/**
 * The machine running the panel is always the first server: it needs no key
 * and no network. Inserted once per organization, never duplicated.
 *
 * The check is for a local row, not for any row: an organization whose first
 * server is remote has rows and still needs this one. `hasServers` used to
 * stand here, and it left exactly that organization without a local server.
 */
export async function ensureLocalServer(organizationId: string): Promise<void> {
  const db = getDb();
  if (await hasLocalServer(db, organizationId)) return;

  const runtime = await detectRuntimes();
  const recommended = runtime.runtimes.find((entry) => entry.name === runtime.recommended);
  const now = new Date();

  await insertServerIfMissing(db, {
    id: randomUUID(),
    organizationId,
    name: "This machine",
    host: "127.0.0.1",
    port: 22,
    username: os.userInfo().username,
    isLocal: true,
    status: recommended?.usable ? "ready" : "pending",
    runtime: runtime.recommended,
    socketPath: await localRuntimeSocket(runtime.recommended),
    dockerVersion: recommended?.version ?? null,
    // Detection already asked the local daemon for its version, so the row
    // starts with a real probe time rather than an empty one.
    lastProbeAt: now,
    lastSeenAt: recommended?.usable ? now : null,
  });
}

export function createServer(input: {
  organizationId: string;
  name: string;
  host: string;
  port: number;
  username: string;
  /** A non-local server is probed over SSH, and a keyless row is unprobeable. */
  privateKey: string;
}): Promise<ServerRow> {
  return insertServer(getDb(), {
    id: randomUUID(),
    organizationId: input.organizationId,
    name: input.name,
    host: input.host,
    port: input.port,
    username: input.username,
    isLocal: false,
    status: "pending",
    privateKeyEncrypted: encryptSecret(input.privateKey),
  });
}

export async function deleteServer(organizationId: string, id: string): Promise<boolean> {
  const db = getDb();
  const row = await findServer(db, organizationId, id);
  if (!row) return false;
  // The panel runs on this machine and reaches its own containers through this
  // row: without it the install can no longer talk to itself.
  if (row.isLocal) {
    throw new ServerRefusal(
      "This machine is where the panel runs and cannot be removed: the install reaches its own containers through it.",
    );
  }
  // Without the row nobody can reach that proxy again, and it would keep the
  // ports. A server that is gone for good has to be removable all the same.
  if (row.status === "ready" && row.proxyInstalled) {
    throw new ServerRefusal(
      `${row.name} still serves domains. Turn that off first, so its proxy is removed. If the server no longer exists, test it and then remove it.`,
    );
  }
  // The row is how the worker reaches those databases; without it they would
  // read as this machine's, and a removal would look for them here.
  const holding = await countServerDatabases(db, id);
  if (holding > 0) {
    throw new ServerRefusal(
      `${row.name} still runs ${holding === 1 ? "a managed database" : `${holding} managed databases`}. Remove ${holding === 1 ? "it" : "them"} first.`,
    );
  }
  return removeServer(db, organizationId, id);
}

/**
 * Asks the worker to install the proxy on a remote server, or to remove it. The
 * row holds what was asked for; the worker repeats its attempts until the
 * server agrees, so a lost notification only delays it.
 */
export async function setServesDomains(
  organizationId: string,
  id: string,
  enabled: boolean,
): Promise<ServerRow | null> {
  const db = getDb();
  const row = await findServer(db, organizationId, id);
  if (!row) return null;
  if (row.isLocal) {
    throw new ServerRefusal("This machine serves domains through the proxy of the install.");
  }
  if (enabled && row.status !== "ready") {
    throw new ServerRefusal(`Test ${row.name} first. It has to be ready before it serves domains.`);
  }
  if (!enabled) {
    const count = await countServerDomains(db, id);
    if (count > 0) {
      throw new ServerRefusal(
        `${count === 1 ? "1 domain is" : `${count} domains are`} served from ${row.name}. Remove ${count === 1 ? "it" : "them"} from the applications there first.`,
      );
    }
  }
  const server = await patchServer(db, id, {
    servesDomains: enabled,
    ...(enabled && !row.proxyInstalled ? { proxyInstalled: true, proxySeenAt: null } : {}),
    proxyError: null,
    updatedAt: new Date(),
  });
  await notifyChannel(db, "server_proxy", "{}").catch(() => undefined);
  return server;
}

/**
 * Probe and persist the result. The key never leaves this function.
 *
 * `status` is `ready` only when a daemon answered and SSH lets the panel reach
 * what it starts; `docker --version` on its own is the client talking. The attempt always records its
 * time and, when it failed, the reason the panel shows.
 */
export async function testServer(organizationId: string, id: string) {
  const db = getDb();
  const row = await findServer(db, organizationId, id);
  if (!row) return null;

  let status: "ready" | "unreachable" = "unreachable";
  let runtime: string | null = null;
  let dockerVersion: string | null = null;
  let socketPath: string | null = null;
  let hostKeyFingerprint = row.hostKeyFingerprint;
  let error: string | null = null;

  if (row.isLocal) {
    const report = await detectRuntimes();
    const recommended = report.runtimes.find((entry) => entry.name === report.recommended);
    runtime = report.recommended;
    status = recommended?.usable ? "ready" : "unreachable";
    dockerVersion = recommended?.version ?? null;
    socketPath = await localRuntimeSocket(report.recommended);
    error = recommended?.usable
      ? null
      : (recommended?.reason ?? "No container runtime is usable on this machine.");
  } else if (!row.privateKeyEncrypted) {
    // The form requires a key now; a row created before that can only be
    // replaced, so say so instead of leaving an unreachable row with no reason.
    error = "This server has no private key stored. Remove it and add it again with the key.";
  } else {
    const result = await probeServer({
      host: row.host,
      port: row.port,
      username: row.username,
      privateKey: decryptSecret(row.privateKeyEncrypted),
      expectedHostKey: row.hostKeyFingerprint,
    });

    if (!result.ok) {
      error = result.error;
    } else {
      runtime = result.runtime;
      dockerVersion = result.version;
      socketPath = result.socketPath;
      status = result.daemon && !result.forwardingError ? "ready" : "unreachable";
      error = result.error ?? result.forwardingError;
      // Trust on first use: pin what the host presented, and never replace a
      // pinned key from a failed probe.
      hostKeyFingerprint = row.hostKeyFingerprint ?? result.fingerprint;
    }
  }

  const server = await patchServer(db, row.id, {
    status,
    // A failed attempt keeps what the last successful one learned, so the row
    // still says which daemon it is describing.
    runtime: runtime ?? row.runtime,
    dockerVersion: dockerVersion ?? row.dockerVersion,
    socketPath: socketPath ?? row.socketPath,
    hostKeyFingerprint,
    lastProbeAt: new Date(),
    lastProbeError: error,
    lastSeenAt: status === "ready" ? new Date() : row.lastSeenAt,
    updatedAt: new Date(),
  });

  return server ? { server, error: error ?? undefined } : null;
}

/** Trust the host key again on the next probe; used after a legitimate reinstall. */
export async function forgetHostKey(organizationId: string, id: string) {
  const db = getDb();
  const row = await findServer(db, organizationId, id);
  if (!row) return null;

  return patchServer(db, row.id, {
    hostKeyFingerprint: null,
    status: "pending",
    updatedAt: new Date(),
  });
}
