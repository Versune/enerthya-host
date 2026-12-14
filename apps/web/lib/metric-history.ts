import {
  METRIC_RANGE_KEYS,
  METRIC_RANGES,
  type MetricPoint,
  metricRangeStart,
  withMetricGaps,
} from "@enerthya/core/metric-history";
import type { MetricStepRow } from "@enerthya/db";
import { z } from "zod";

const rangeSchema = z.enum(METRIC_RANGE_KEYS).default("1h");

/** Answers one chart: the range in the query string, read with the given query. */
export async function answerMetricHistory(
  request: Request,
  read: (window: { since: Date; stepSeconds: number }) => Promise<MetricStepRow[]>,
): Promise<Response> {
  const asked = new URL(request.url).searchParams.get("range") ?? undefined;
  const range = rangeSchema.safeParse(asked);
  if (!range.success) {
    return Response.json(
      { error: `Choose one of ${METRIC_RANGE_KEYS.join(", ")}.` },
      { status: 400 },
    );
  }
  const now = new Date();
  const steps = await read({
    since: metricRangeStart(range.data, now),
    stepSeconds: METRIC_RANGES[range.data].stepSeconds,
  });
  const points: MetricPoint[] = withMetricGaps(steps, range.data, now);
  return Response.json({ points });
}
