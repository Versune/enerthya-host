import { randomUUID } from "node:crypto";
import os from "node:os";
import { decryptSecret, encryptSecret, probeServer } from "@enerthya/core";
import {
  findServer,
  getDb,
  hasLocalServer,
  insertServer,
  insertServerIfMissing,
  patchServer,
  removeServer,
  type ServerSummary,
  selectServers,
} from "@enerthya/db";
import { detectRuntimes, localRuntimeSocket } from "@/lib/runtime";

export type ServerRow = ServerSummary;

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

export function deleteServer(organizationId: string, id: string): Promise<boolean> {
  return removeServer(getDb(), organizationId, id);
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
