import { randomBytes } from "node:crypto";
import { compareTableRows, type TableRows } from "@enerthya/core/backup-note";
import {
  createAndStart,
  execCapture,
  execInContainer,
  type RuntimeConnection,
  stopAndRemove,
} from "@enerthya/core/runtime";
import tar from "tar-fs";
import { parseTableRows, TABLE_ROWS_QUERY } from "./database-snapshot";

const READY_TIMEOUT_MS = 90_000;

async function waitReady(runtime: RuntimeConnection, containerId: string): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const code = await execInContainer(runtime.client, containerId, [
      "pg_isready",
      "-U",
      "postgres",
    ]).catch(() => 1);
    if (code === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("The verification server did not accept connections within 90s.");
}

/** Rows per table of a copy nobody else writes to. */
export async function tableRowCounts(
  runtime: RuntimeConnection,
  containerId: string,
  database: string,
  user: string,
): Promise<TableRows[]> {
  const { code, output } = await execCapture(runtime.client, containerId, [
    ...["psql", "-U", user, "-d", database, "-tA", "-F", "\t", "-c", TABLE_ROWS_QUERY],
  ]);
  if (code !== 0) throw new Error(`Counting rows failed: ${output.toString().slice(0, 300)}`);
  return parseTableRows(output.toString());
}

/**
 * Restores a dump into a throwaway server and compares every table. Throws
 * with the first difference: a dump that was written is not a backup, one that
 * came back row for row is.
 */
export async function verifyDump(
  runtime: RuntimeConnection,
  dump: {
    /** Names the server and lets a restarted worker find one left behind. */
    id: string;
    directory: string;
    fileName: string;
    /** The same major version the dump came from. */
    image: string;
    expected: TableRows[];
  },
): Promise<void> {
  const { client } = runtime;
  // A second server, nothing mounted, no published port: if the dump is
  // broken this is where it shows.
  const server = await createAndStart(client, {
    name: `enerthya-verify-${dump.id.slice(0, 8)}`,
    image: dump.image,
    containerPort: 5432,
    // No host port, no restart policy, a per-run password: if the worker
    // dies mid-backup this container must not survive with somebody's data.
    publishPort: false,
    restartPolicy: "no",
    memoryMb: 1024,
    nanoCpus: 1_000_000_000,
    pidsLimit: 512,
    labels: { "enerthya.managed": "true", "enerthya.verification": dump.id },
    env: [`POSTGRES_PASSWORD=${randomBytes(24).toString("hex")}`, "POSTGRES_DB=postgres"],
  });
  try {
    await waitReady(runtime, server.id);
    const archive = tar.pack(dump.directory, { entries: [dump.fileName] });
    await client.getContainer(server.id).putArchive(archive, { path: "/tmp" });

    const created = await execInContainer(client, server.id, [
      ...["createdb", "-U", "postgres", "verify"],
    ]);
    if (created !== 0) throw new Error("The verification server refused to create a database.");

    const restored = await execCapture(client, server.id, [
      ...["pg_restore", "-U", "postgres", "-d", "verify", "--no-owner", "--no-acl"],
      `/tmp/${dump.fileName}`,
    ]);
    if (restored.code !== 0) {
      throw new Error(`pg_restore failed: ${restored.output.toString().slice(-300)}`);
    }

    const rows = await tableRowCounts(runtime, server.id, "verify", "postgres");
    const mismatch = compareTableRows(dump.expected, rows);
    if (mismatch) throw new Error(`Restore verification failed: ${mismatch}`);
  } finally {
    await stopAndRemove(client, server.id).catch(() => undefined);
  }
}
