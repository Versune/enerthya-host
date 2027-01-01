"use client";

import {
  METRIC_RANGE_KEYS,
  METRIC_RANGES,
  type MetricPoint,
  type MetricRange,
  type MetricStep,
} from "@enerthya/core/metric-history";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

const onAxis = (at: number, range: MetricRange) =>
  (range === "7d" ? day : clock).format(new Date(at * 1000));
const inFull = (at: number) =>
  `${day.format(new Date(at * 1000))}, ${clock.format(new Date(at * 1000))}`;

const percent = (value: number) => `${Math.round(value * 10) / 10}%`;
const bytes = (value: number) =>
  value >= 1024 ** 3
    ? `${(value / 1024 ** 3).toFixed(1)} GB`
    : `${Math.round(value / 1024 ** 2)} MB`;

const tick = { fill: "var(--ink-60)", fontFamily: "var(--font-display)", fontSize: 13 };

/** One label a day when the range covers several; otherwise the chart chooses. */
const ticksOf = (points: MetricPoint[], range: MetricRange) =>
  range === "7d"
    ? points.map((point) => point.at).filter((at) => new Date(at * 1000).getHours() === 0)
    : undefined;

type Metric = {
  peak: "cpuPeak" | "memoryPeak";
  average: "cpu" | "memory";
  label: string;
  format: (value: number) => string;
};

const METRICS: Metric[] = [
  { peak: "cpuPeak", average: "cpu", label: "CPU", format: percent },
  { peak: "memoryPeak", average: "memory", label: "Memory", format: bytes },
];

/**
 * The line is the highest sample of each step, not the average: an hour holds
 * sixty of them, and the one minute that matters would disappear in it.
 */
function Chart({
  metric,
  points,
  measured,
  range,
}: {
  metric: Metric;
  points: MetricPoint[];
  measured: MetricStep[];
  range: MetricRange;
}) {
  const highest = measured.reduce((top, step) =>
    step[metric.peak] > top[metric.peak] ? step : top,
  );
  const summary = `highest ${metric.format(highest[metric.peak])} at ${inFull(highest.at)}`;
  return (
    <figure className="stats__chart">
      <figcaption className="stats__chart-label">
        {metric.label} <span className="deployment__meta">{summary}</span>
      </figcaption>
      <div
        role="img"
        aria-label={`${metric.label}, last ${METRIC_RANGES[range].label}: ${summary}`}
      >
        <ResponsiveContainer width="100%" height={140} minWidth={0}>
          {/* The figure above is the accessible name; a stop on each chart would have none. */}
          <AreaChart
            accessibilityLayer={false}
            data={points}
            margin={{ top: 8, right: 0, bottom: 0, left: 2 }}
          >
            <CartesianGrid vertical={false} stroke="var(--rule)" />
            <XAxis
              dataKey="at"
              axisLine={false}
              tickLine={false}
              tickMargin={10}
              height={34}
              minTickGap={range === "7d" ? 24 : 48}
              ticks={ticksOf(points, range)}
              tick={tick}
              tickFormatter={(at: number) => onAxis(at, range)}
            />
            <YAxis
              orientation="right"
              axisLine={false}
              tickLine={false}
              tickCount={3}
              width={64}
              domain={[0, "auto"]}
              tick={tick}
              tickFormatter={metric.format}
            />
            <Tooltip
              contentStyle={{
                background: "var(--paper)",
                border: "1px solid var(--rule-strong)",
                borderRadius: 8,
                color: "var(--ink)",
                fontFamily: "var(--font-display)",
                fontSize: 13,
              }}
              labelStyle={{ color: "var(--ink-60)" }}
              itemStyle={{ color: "var(--ink)" }}
              formatter={(value, _name, item) => [
                `${metric.format(Number(value))}, ${metric.format((item.payload as MetricStep)[metric.average])} on average`,
                metric.label,
              ]}
              labelFormatter={(at) => inFull(Number(at))}
            />
            <Area
              type="linear"
              dataKey={metric.peak}
              stroke="var(--meter)"
              strokeWidth={1.75}
              fill="var(--chart-area)"
              fillOpacity={1}
              // A lone minute between two gaps has no line to belong to.
              dot={measured.length < 3 ? { r: 2, fill: "var(--meter)", fillOpacity: 1 } : false}
              connectNulls={false}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

/**
 * CPU and memory over time, from the samples the worker stores every minute.
 * A break in the line is a time nobody could measure: the container or the
 * worker was not running.
 */
export function MetricHistory({ source, heading }: { source: string; heading?: ReactNode }) {
  const [range, setRange] = useState<MetricRange>("1h");
  const { data, error } = useQuery<MetricPoint[]>({
    queryKey: ["metric-history", source, range],
    queryFn: async () => {
      const response = await fetch(`${source}?range=${range}`);
      const body = (await response.json().catch(() => ({}))) as {
        points?: MetricPoint[];
        error?: string;
      };
      if (!response.ok || !body.points) {
        throw new Error(body.error ?? `The panel answered ${response.status}.`);
      }
      return body.points;
    },
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const measured = (data ?? []).filter((point): point is MetricStep => point.cpu !== null);

  return (
    <div className="history">
      <div className="history__head">
        {heading}
        <fieldset className="history__ranges">
          <legend className="sr-only">Time range</legend>
          {METRIC_RANGE_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              className="history__range"
              aria-pressed={key === range}
              onClick={() => setRange(key)}
            >
              {METRIC_RANGES[key].label}
            </button>
          ))}
        </fieldset>
      </div>
      {measured.length > 0 && error ? <p className="deployment__meta">{error.message}</p> : null}
      {data && measured.length > 0 ? (
        METRICS.map((metric) => (
          <Chart
            key={metric.peak}
            metric={metric}
            points={data}
            measured={measured}
            range={range}
          />
        ))
      ) : (
        // As high as the two charts: waiting, empty or refused, nothing below moves.
        <p className="deployment__meta history__blank">
          {error
            ? error.message
            : data
              ? `Nothing was measured in the last ${METRIC_RANGES[range].label}. The worker stores one sample a minute while the container runs.`
              : "Reading the history…"}
        </p>
      )}
    </div>
  );
}
