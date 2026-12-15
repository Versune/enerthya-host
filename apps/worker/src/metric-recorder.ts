import { parseRemoteHostStats, REMOTE_HOST_STATS_COMMAND } from "@enerthya/core/host-stats";
import {
  METRIC_INTERVAL_MS,
  METRIC_RETENTION_MS,
  metricMinute,
} from "@enerthya/core/metric-history";
import { readContainerStats } from "@enerthya/core/runtime";
import { readStats } from "@enerthya/core/stats";
import { runServerCommand } from "@enerthya/core/transport";
import {
  type ApplicationMeasurement,
  type Database,
  deleteMetricsBefore,
  getDb,
  insertApplicationMetrics,
  insertHostMetric,
  insertServerMetrics,
  type ServerMeasurement,
  selectReadyRemoteServers,
  selectServingContainers,
} from "@enerthya/db";
import { collectHostStats } from "./host-stats-server";
import { logger } from "./log";
import { connectContainerHost, serverTransport } from "./server-runtime";

/** A host that does not answer must not hold the minute of the others. */
const ANSWER_TIMEOUT_MS = 15_000;
/** The runtime takes about a second to answer one; a few at a time is enough. */
const AT_ONCE = 5;
const CLEANUP_EVERY_MS = 3_600_000;

async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("no answer in time")), ANSWER_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function measure(target: {
  applicationId: string;
  containerId: string;
}): Promise<ApplicationMeasurement | null> {
  const { client } = await connectContainerHost(target.containerId);
  const sample = readStats(await readContainerStats(client, target.containerId));
  // The runtime answers for a stopped container too, with nothing in it. Stored,
  // that would draw a calm application where there was none.
  if (sample.memoryUsed <= 0) return null;
  return { applicationId: target.applicationId, ...sample };
}

/** Measures this machine and every application it serves, once. */
export async function recordMetrics(now = new Date()): Promise<void> {
  const db = getDb();
  const at = metricMinute(now);

  const host = inTime(collectHostStats()).then(({ cpuPercent, memoryUsed, memoryTotal }) =>
    insertHostMetric(db, at, { cpuPercent, memoryUsed, memoryLimit: memoryTotal }),
  );
  // Handled below, after the applications; without this a fast failure would
  // count as unhandled meanwhile.
  host.catch(() => {});

  const waiting = await selectServingContainers(db);
  const measured: ApplicationMeasurement[] = [];
  let unanswered = 0;
  const next = async (): Promise<void> => {
    for (let target = waiting.pop(); target; target = waiting.pop()) {
      const sample = await inTime(measure(target)).catch(() => {
        unanswered += 1;
        return null;
      });
      if (sample) measured.push(sample);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  await insertApplicationMetrics(db, at, measured);
  if (unanswered > 0) logger.debug({ unanswered }, "some containers were not measured");
  await recordServerMetrics(db, at);
  await host;
}

/**
 * Reads every ready remote server over SSH. One that does not answer in time
 * leaves a gap for that minute, never a guessed value, and never holds the others.
 */
export async function recordServerMetrics(db: Database, at: Date): Promise<void> {
  const waiting = await selectReadyRemoteServers(db);
  const measured: ServerMeasurement[] = [];
  const next = async (): Promise<void> => {
    for (let server = waiting.pop(); server; server = waiting.pop()) {
      const id = server.id;
      const sample = await inTime(
        runServerCommand(serverTransport(server), REMOTE_HOST_STATS_COMMAND).then(
          parseRemoteHostStats,
        ),
      ).catch((error: unknown) => {
        logger.debug(
          { serverId: id, error: error instanceof Error ? error.message : String(error) },
          "a remote server was not measured",
        );
        return null;
      });
      if (sample && sample.memoryTotal > 0) {
        measured.push({
          serverId: id,
          cpuPercent: sample.cpuPercent,
          memoryUsed: sample.memoryUsed,
          memoryLimit: sample.memoryTotal,
        });
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  await insertServerMetrics(db, at, measured);
}

export function startMetricRecorder(): void {
  let running = false;
  let cleanedAt = 0;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await recordMetrics();
      if (Date.now() - cleanedAt >= CLEANUP_EVERY_MS) {
        await deleteMetricsBefore(getDb(), new Date(Date.now() - METRIC_RETENTION_MS));
        cleanedAt = Date.now();
      }
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "could not record the metrics of this minute",
      );
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(() => void run(), METRIC_INTERVAL_MS).unref();
}
