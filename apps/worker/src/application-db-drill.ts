import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareTableRows, type TableRows } from "@enerthya/core/backup-note";
import { decryptSecret } from "@enerthya/core/crypto";
import { type DatabaseCredentials, databaseContainerName } from "@enerthya/core/database-address";
import {
  DATABASE_ENGINES,
  databaseCommand,
  databaseEnv,
  databaseImage,
  type ManagedEngine,
} from "@enerthya/core/database-engines";
import {
  connectToNetwork,
  createAndStart,
  ensureNetwork,
  ensureVolume,
  execCapture,
  execInContainer,
  type RuntimeConnection,
  removeNetwork,
  removeVolume,
  stopAndRemove,
} from "@enerthya/core/runtime";
import {
  type BackupJobRow,
  getDb,
  selectBackupJob,
  selectDatabaseEnvironments,
  selectManagedDatabaseForWorker,
  selectNewestSuccessfulBackupId,
} from "@enerthya/db";
import tar from "tar-fs";
import { readStoredDump } from "./backup";
import { tableRowCounts } from "./dump-verification";
import { logger } from "./log";
import { mysqlRestoreFile, mysqlTableRowCounts, waitForMysql } from "./mysql";

const READY_TIMEOUT_MS = 90_000;

export type DatabaseDrillOutcome =
  { skipped: string } | { summary: string; containers: { id: string; volume: string }[] };

type DrillableDatabase = {
  id: string;
  name: string;
  engine: ManagedEngine;
  version: string;
  credentials: DatabaseCredentials;
  backup: BackupJobRow & { storagePath: string };
};

async function waitForPostgres(
  runtime: RuntimeConnection,
  containerId: string,
  user: string,
): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const code = await execInContainer(runtime.client, containerId, [
      "pg_isready",
      "-U",
      user,
    ]).catch(() => 1);
    if (code === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("The drill database did not accept connections within 90s.");
}

/**
 * Restores every managed database of the environment into a throwaway server on
 * the drill network, so the application can be started against a real restore
 * instead of an empty or missing database. Nothing is left running: the caller
 * removes the containers, volumes and network.
 */
export async function drillEnvironmentDatabases(input: {
  runtime: RuntimeConnection;
  organizationId: string;
  environmentId: string;
  network: string;
  runId: string;
}): Promise<DatabaseDrillOutcome> {
  const db = getDb();
  const databaseIds = (await selectDatabaseEnvironments(db)).get(input.environmentId) ?? [];
  if (databaseIds.length === 0) return { skipped: "the environment has no managed database" };

  const prepared: DrillableDatabase[] = [];
  for (const id of databaseIds) {
    const row = await selectManagedDatabaseForWorker(db, id);
    if (!row) return { skipped: `database ${id} no longer exists` };
    const backupId = await selectNewestSuccessfulBackupId(db, id);
    const backup = backupId ? await selectBackupJob(db, backupId) : null;
    if (!backup?.storagePath) return { skipped: `database ${row.name} has no finished backup` };
    if (backup.engine !== row.engine) {
      return { skipped: `database ${row.name} has a backup of another engine` };
    }
    if (row.engine !== "postgres" && row.engine !== "mysql" && row.engine !== "mariadb") {
      return {
        skipped: `database ${row.name} uses ${row.engine}, which the app drill does not restore yet`,
      };
    }
    prepared.push({
      id: row.id,
      name: row.name,
      engine: row.engine,
      version: row.version,
      credentials: JSON.parse(decryptSecret(row.credentialsEncrypted)) as DatabaseCredentials,
      backup: backup as DrillableDatabase["backup"],
    });
  }

  // The containers keep the production names, so the application resolves them
  // without any env rewrite. A name already taken means the target runs that
  // database; renaming would change what the app connects to, so skip.
  const existing = await input.runtime.client.listContainers({
    all: true,
    filters: { name: prepared.map((database) => databaseContainerName(database.id)) },
  });
  if (existing.length > 0) return { skipped: "the target already runs one of these databases" };

  await ensureNetwork(input.runtime.client, input.network, {
    "enerthya.drill": input.runId,
  });

  const started: { id: string; volume: string }[] = [];
  const dir = await mkdtemp(join(tmpdir(), "enerthya-db-drill-"));
  try {
    for (const [index, database] of prepared.entries()) {
      const volume = `enerthya-drill-${input.runId.slice(0, 8)}-${index}`;
      await ensureVolume(input.runtime.client, volume);
      const container = await createAndStart(input.runtime.client, {
        name: databaseContainerName(database.id),
        image: databaseImage(database.engine, database.version),
        containerPort: DATABASE_ENGINES[database.engine].port,
        memoryMb: 1024,
        nanoCpus: 1_000_000_000,
        pidsLimit: 512,
        restartPolicy: "no",
        labels: { "enerthya.drill": input.runId },
        env: databaseEnv(database.engine, database.credentials),
        command: databaseCommand(database.engine, database.credentials.password),
        volumes: [{ source: volume, target: DATABASE_ENGINES[database.engine].dataDir }],
      });
      started.push({ id: container.id, volume });
      await connectToNetwork(input.runtime.client, input.network, container.id);

      if (database.engine === "postgres") {
        await waitForPostgres(input.runtime, container.id, database.credentials.username);
      } else {
        await waitForMysql(
          input.runtime,
          container.id,
          database.engine === "mariadb" ? "mariadb-admin" : "mysqladmin",
          "root",
          database.credentials.password,
        );
      }

      const dump = await readStoredDump(
        database.backup.storagePath,
        database.backup.destination,
        database.backup.organizationId,
      );
      const fileName = `drill-${database.id.slice(0, 8)}.dump`;
      const localPath = join(dir, fileName);
      await writeFile(localPath, dump);
      const archive = tar.pack(dir, { entries: [fileName] });
      await input.runtime.client.getContainer(container.id).putArchive(archive, { path: "/tmp" });

      if (database.engine === "postgres") {
        const restored = await execCapture(input.runtime.client, container.id, [
          "pg_restore",
          "-U",
          database.credentials.username,
          "-d",
          database.credentials.database,
          "--no-owner",
          "--no-acl",
          `/tmp/${fileName}`,
        ]);
        if (restored.code !== 0) {
          throw new Error(
            `pg_restore failed for ${database.name}: ${restored.output.toString().slice(-300)}`,
          );
        }
        const rows = await tableRowCounts(
          input.runtime,
          container.id,
          database.credentials.database,
          database.credentials.username,
        );
        assertMatches(database, rows);
      } else {
        await mysqlRestoreFile(
          input.runtime,
          container.id,
          database.engine,
          database.credentials.database,
          database.credentials.username,
          database.credentials.password,
          `/tmp/${fileName}`,
        );
        const rows = await mysqlTableRowCounts(
          input.runtime,
          container.id,
          database.engine,
          database.credentials.database,
          database.credentials.username,
          database.credentials.password,
        );
        assertMatches(database, rows);
      }

      logger.info(
        { database: database.name, backup: database.backup.id },
        "drill database restored",
      );
    }

    return {
      summary: `${prepared.length} database(s) restored from their backups`,
      containers: started,
    };
  } catch (error) {
    for (const container of started) {
      await stopAndRemove(input.runtime.client, container.id).catch(() => undefined);
      await removeVolume(input.runtime.client, container.volume).catch(() => undefined);
    }
    await removeNetwork(input.runtime.client, input.network).catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

function assertMatches(database: DrillableDatabase, rows: TableRows[]): void {
  if (!database.backup.tableCounts) return;
  const mismatch = compareTableRows(database.backup.tableCounts, rows);
  if (mismatch) throw new Error(`Restore verification failed for ${database.name}: ${mismatch}`);
}
