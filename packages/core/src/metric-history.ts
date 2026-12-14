/** The worker writes one sample a minute and drops what is older than this. */
export const METRIC_INTERVAL_MS = 60_000;
export const METRIC_RETENTION_MS = 7 * 86_400_000;

/**
 * What the panel can draw. A longer range has wider steps, so every chart stays
 * between 60 and 168 points whatever it covers.
 */
export const METRIC_RANGES = {
  "1h": { label: "1 hour", spanSeconds: 3_600, stepSeconds: 60 },
  "24h": { label: "24 hours", spanSeconds: 86_400, stepSeconds: 600 },
  "7d": { label: "7 days", spanSeconds: 604_800, stepSeconds: 3_600 },
} as const;

export type MetricRange = keyof typeof METRIC_RANGES;
export const METRIC_RANGE_KEYS = Object.keys(METRIC_RANGES) as [MetricRange, ...MetricRange[]];

/** One step of a chart. `at` is the second the step starts, since the epoch. */
export type MetricStep = {
  at: number;
  cpu: number;
  cpuPeak: number;
  memory: number;
  memoryPeak: number;
  memoryLimit: number;
};

export type MetricGap = { at: number; cpu: null; memory: null };
export type MetricPoint = MetricStep | MetricGap;

/** The minute a sample belongs to: a second writer in the same minute changes nothing. */
export function metricMinute(now = new Date()): Date {
  return new Date(Math.floor(now.getTime() / METRIC_INTERVAL_MS) * METRIC_INTERVAL_MS);
}

/** The start of the first step of a range, aligned the same way the query groups. */
export function metricRangeStart(range: MetricRange, now = new Date()): Date {
  const { spanSeconds, stepSeconds } = METRIC_RANGES[range];
  const lastStep = Math.floor(now.getTime() / 1000 / stepSeconds) * stepSeconds;
  return new Date((lastStep - spanSeconds + stepSeconds) * 1000);
}

/**
 * Every step of the range, with the ones nobody measured left empty. A line
 * drawn straight across them would claim the application was running.
 */
export function withMetricGaps(
  steps: MetricStep[],
  range: MetricRange,
  now = new Date(),
): MetricPoint[] {
  const { spanSeconds, stepSeconds } = METRIC_RANGES[range];
  const first = metricRangeStart(range, now).getTime() / 1000;
  const measured = new Map(steps.map((step) => [step.at, step]));
  return Array.from({ length: spanSeconds / stepSeconds }, (_, index) => {
    const at = first + index * stepSeconds;
    return measured.get(at) ?? { at, cpu: null, memory: null };
  });
}
