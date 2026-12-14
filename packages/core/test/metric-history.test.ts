import { describe, expect, it } from "vitest";
import {
  METRIC_RANGE_KEYS,
  METRIC_RANGES,
  METRIC_RETENTION_MS,
  type MetricStep,
  metricMinute,
  metricRangeStart,
  withMetricGaps,
} from "../src/metric-history";

const now = new Date("2026-12-14T03:07:42.500Z");
const step = (iso: string): MetricStep => ({
  at: new Date(iso).getTime() / 1000,
  cpu: 10,
  cpuPeak: 90,
  memory: 100,
  memoryPeak: 120,
  memoryLimit: 512,
});

describe("metric history", () => {
  it("gives two samples of the same minute the same key", () => {
    expect(metricMinute(now).toISOString()).toBe("2026-12-14T03:07:00.000Z");
    expect(metricMinute(new Date("2026-12-14T03:07:00.000Z"))).toEqual(metricMinute(now));
  });

  it("ends every range at the step that is running, and keeps enough to draw it", () => {
    for (const range of METRIC_RANGE_KEYS) {
      const { spanSeconds, stepSeconds } = METRIC_RANGES[range];
      const points = withMetricGaps([], range, now);
      const last = points.at(-1)?.at ?? 0;
      expect(points).toHaveLength(spanSeconds / stepSeconds);
      expect(last).toBeLessThanOrEqual(now.getTime() / 1000);
      expect(last + stepSeconds).toBeGreaterThan(now.getTime() / 1000);
      expect(points[0]?.at).toBe(metricRangeStart(range, now).getTime() / 1000);
      expect(now.getTime() - metricRangeStart(range, now).getTime()).toBeLessThanOrEqual(
        METRIC_RETENTION_MS,
      );
    }
  });

  it("leaves a step nobody measured empty instead of joining its neighbours", () => {
    const before = step("2026-12-14T03:04:00Z");
    const after = step("2026-12-14T03:06:00Z");
    const points = withMetricGaps([before, after], "1h", now);
    expect(points.slice(-4)).toEqual([
      before,
      { at: before.at + 60, cpu: null, memory: null },
      after,
      { at: after.at + 60, cpu: null, memory: null },
    ]);
  });
});
