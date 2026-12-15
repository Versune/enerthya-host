import {
  connectRuntime,
  type RuntimeConnection,
  removeVolume,
  stopAndRemove,
} from "@enerthya/core/runtime";
import {
  getDb,
  selectDatabaseVolumeNames,
  selectExistingApplicationIds,
  selectExistingDatabaseIds,
  selectInFlightApplicationIds,
  selectReadyRemoteServers,
  withAdvisoryLock,
} from "@enerthya/db";
import { logger } from "./log";
import { connectHost } from "./server-runtime";

const GRACE_MS = Number(process.env.ENERTHYA_ORPHAN_GRACE_MS ?? 15 * 60_000);
const MODE = process.env.ENERTHYA_ORPHAN_SWEEP ?? "dry-run";

export type SweepResult = { containers: string[]; volumes: string[] };

/**
 * Removes managed containers and database volumes whose owning row no longer
 * exists. This is the backstop for a delete path that removed the row before
 * the worker could tear the resource down; the grace window and the in-flight
 * deployment check keep it away from a deployment that is still starting.
 */
export async function sweepOrphanResources(
  options: { dryRun?: boolean; now?: number } = {},
): Promise<SweepResult> {
  const dryRun = options.dryRun ?? MODE !== "on";
  const now = options.now ?? Date.now();
  const total: SweepResult = { containers: [], volumes: [] };

  const local = await connectRuntime();
  if (local) add(total, await sweepHost(local, "orphan-sweep", { dryRun, now }));

  // Each remote server on its own lock; one that does not answer is skipped,
  // never treated as empty, and the next run tries it again.
  for (const server of await selectReadyRemoteServers(getDb())) {
    try {
      const runtime = await connectHost(server);
      add(total, await sweepHost(runtime, `orphan-sweep:${server.id}`, { dryRun, now }));
    } catch (error) {
      logger.warn(
        { serverId: server.id, error: error instanceof Error ? error.message : String(error) },
        "orphan sweep skipped a server that did not answer",
      );
    }
  }
  return total;
}

function add(total: SweepResult, result: SweepResult): void {
  total.containers.push(...result.containers);
  total.volumes.push(...result.volumes);
}

/** One host's sweep, under that host's lock. */
async function sweepHost(
  runtime: RuntimeConnection,
  lockKey: string,
  { dryRun, now }: { dryRun: boolean; now: number },
): Promise<SweepResult> {
  const db = getDb();
  const result = await withAdvisoryLock(db, lockKey, async () => {
    const containers = await runtime.client.listContainers({
      all: true,
      filters: { label: ["enerthya.managed=true"] },
    });

    const applications = new Set<string>();
    const databaseIds = new Set<string>();
    for (const container of containers) {
      if (container.Labels?.["enerthya.verification"]) continue;
      const application = container.Labels?.["enerthya.application"];
      const database = container.Labels?.["enerthya.database"];
      if (application) applications.add(application);
      else if (database) databaseIds.add(database);
    }

    const existingApplications = await selectExistingApplicationIds(db, [...applications]);
    const existingDatabases = await selectExistingDatabaseIds(db, [...databaseIds]);
    const inFlight = await selectInFlightApplicationIds(db);

    const removedContainers: string[] = [];
    for (const container of containers) {
      if (container.Labels?.["enerthya.verification"]) continue;
      const application = container.Labels?.["enerthya.application"];
      const database = container.Labels?.["enerthya.database"];
      if (!application && !database) continue;
      if (application && (existingApplications.has(application) || inFlight.has(application))) {
        continue;
      }
      if (database && existingDatabases.has(database)) continue;
      const created =
        typeof container.Created === "number"
          ? container.Created * 1000
          : Date.parse(String(container.Created));
      if (!Number.isFinite(created) || now - created < GRACE_MS) continue;

      logger.warn(
        { containerId: container.Id, applicationId: application, databaseId: database },
        dryRun ? "would remove orphaned container" : "removing orphaned container",
      );
      if (!dryRun) await stopAndRemove(runtime.client, container.Id);
      removedContainers.push(container.Id);
    }

    // A stack called "db" had volumes named enerthya-db-*, like a managed
    // database's. Those carry an application label; a database's never does.
    const volumes = ((await runtime.client.listVolumes()).Volumes ?? []).filter(
      (volume) => !volume.Labels?.["enerthya.application"],
    );
    const managedNames = volumes
      .map((volume) => volume.Name)
      .filter((name) => name.startsWith("enerthya-db-"));
    const referenced = await selectDatabaseVolumeNames(db, managedNames);

    const removedVolumes: string[] = [];
    for (const volume of volumes) {
      if (!volume.Name.startsWith("enerthya-db-") || referenced.has(volume.Name)) continue;
      const createdAt = (volume as { CreatedAt?: string }).CreatedAt;
      const created = Date.parse(createdAt ?? "");
      if (!Number.isFinite(created) || now - created < GRACE_MS) continue;

      logger.warn(
        { volume: volume.Name },
        dryRun ? "would remove orphaned volume" : "removing orphaned volume",
      );
      if (!dryRun) await removeVolume(runtime.client, volume.Name);
      removedVolumes.push(volume.Name);
    }

    return { containers: removedContainers, volumes: removedVolumes };
  });

  if (!result.locked) {
    logger.warn({ lockKey }, "orphan sweep skipped: another sweep is running");
    return { containers: [], volumes: [] };
  }
  return result.value;
}

export function startOrphanSweep(): void {
  if (MODE === "off") return;
  const run = () =>
    void sweepOrphanResources().catch((error: unknown) =>
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "orphan sweep failed",
      ),
    );
  run();
  const timer = setInterval(run, 60 * 60_000);
  timer.unref();
}
