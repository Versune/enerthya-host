"use client";

import { useQuery } from "@tanstack/react-query";
import type { CSSProperties } from "react";
import { MetricHistory } from "@/components/metrics/MetricHistory";

type Sample = {
  cpuPercent: number;
  loadAverage: number;
  memoryUsed: number;
  memoryTotal: number;
  diskUsed: number;
  diskTotal: number;
  diskPercent: number;
  uptimeSeconds: number;
  cores: number;
  platform: string;
};

function gigabytes(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function days(seconds: number): string {
  const value = Math.floor(seconds / 86_400);
  return value === 1 ? "1 day" : `${value} days`;
}

/** One reading. The meter under it only repeats the figure, so it has no colour code. */
function Meter({
  label,
  value,
  unit,
  detail,
  percent,
}: {
  label: string;
  value: string;
  unit?: string;
  detail: string;
  percent?: number;
}) {
  const filled = percent === undefined ? undefined : Math.min(100, Math.max(0, percent));
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <span className="meters__value">
          {value}
          {unit ? <small>{unit}</small> : null}
        </span>
        {filled === undefined ? (
          <span className="meters__gap" />
        ) : (
          <span
            className="meters__bar"
            role="progressbar"
            aria-label={`${label} usage`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(filled)}
            style={{ "--value": `${filled}%` } as CSSProperties}
          />
        )}
        {detail}
      </dd>
    </div>
  );
}

/**
 * The machine the worker runs on, or the remote `server`, polled every ten
 * seconds while it is shown. Container numbers answer "is the app healthy";
 * these answer "is the host".
 */
export function HostMeters({ server, compact }: { server?: string; compact?: boolean } = {}) {
  const { data, error } = useQuery<Sample>({
    queryKey: ["host-stats", server ?? "local"],
    queryFn: async () => {
      const response = await fetch(
        server ? `/api/host/stats?server=${encodeURIComponent(server)}` : "/api/host/stats",
      );
      const body = (await response.json().catch(() => ({}))) as Sample & { error?: string };
      if (!response.ok) throw new Error(body.error ?? `The panel answered ${response.status}.`);
      return body;
    },
    refetchInterval: 10_000,
  });

  if (error)
    return (
      <p className="machine__note">
        {error.message}
        {/worker/i.test(error.message) ? " Start the worker service to read this machine." : null}
      </p>
    );
  if (!data)
    return (
      <p className="machine__note" data-loading>
        {server ? "Reading this server…" : "Reading this machine…"}
      </p>
    );
  const memoryPercent = data.memoryTotal > 0 ? (data.memoryUsed / data.memoryTotal) * 100 : 0;

  return (
    <dl className={compact ? "meters meters--compact" : "meters"}>
      <Meter
        label="CPU"
        value={`${data.cpuPercent}`}
        unit="%"
        detail={`load ${data.loadAverage.toFixed(2)}, ${data.cores} cores`}
        percent={data.cpuPercent}
      />
      <Meter
        label="Memory"
        value={(data.memoryUsed / 1024 ** 3).toFixed(1)}
        unit=" GB"
        detail={`of ${gigabytes(data.memoryTotal)}`}
        percent={memoryPercent}
      />
      <Meter
        label="Disk"
        value={`${data.diskPercent}`}
        unit="%"
        detail={`${gigabytes(data.diskUsed)} of ${gigabytes(data.diskTotal)}`}
        percent={data.diskPercent}
      />
      <Meter label="Uptime" value={days(data.uptimeSeconds)} detail={data.platform} />
    </dl>
  );
}

/**
 * Both readings of a remote server. What happened before it stopped answering
 * is what somebody looks for now, so the history stays under an error.
 */
export function HostStats({ server }: { server: string }) {
  return (
    <div className="stats">
      <HostMeters server={server} compact />
      <MetricHistory source={`/api/servers/${encodeURIComponent(server)}/metrics`} />
    </div>
  );
}
