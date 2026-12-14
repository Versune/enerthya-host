import {
  METRIC_INTERVAL_MS,
  METRIC_RETENTION_MS,
  metricMinute,
} from "@enerthya/core/metric-history";
import { readContainerStats } from "@enerthya/core/runtime";
import { readStats } from "@enerthya/core/stats";
import {
  type ApplicationMeasurement,
  deleteMetricsBefore,
  getDb,
  insertApplicationMetrics,
  insertHostMetric,
  selectServingContainers,
} from "@enerthya/db";
import { collectHostStats } from "./host-stats-server";
import { logger } from "./log";
import { connectContainerHost } from "./server-runtime";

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
  await host;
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
