"use client";

import { useQuery } from "@tanstack/react-query";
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

function StatCard({
  label,
  value,
  detail,
  percent,
}: {
  label: string;
  value: string;
  detail: string;
  percent?: number;
}) {
  return (
    <div className="stat-card">
      <span className="label">{label}</span>
      <strong className="stat-card__value">{value}</strong>
      {typeof percent === "number" ? (
        <div
          className="stat-card__bar"
          role="progressbar"
          aria-label={`${label} usage`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(percent)}
        >
          <span style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
        </div>
      ) : null}
      <span className="stat-card__detail">{detail}</span>
    </div>
  );
}

/**
 * The machine the worker runs on, or the remote `server`, polled every ten
 * seconds while it is shown. Container numbers answer "is the app healthy";
 * these answer "is the host". The worker keeps seven days of both.
 */
export function HostStats({ server }: { server?: string } = {}) {
  const history = server
    ? `/api/servers/${encodeURIComponent(server)}/metrics`
    : "/api/host/metrics";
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

  // What happened before the worker stopped is what somebody looks for now.
  if (error)
    return (
      <div className="stats">
        <p className="deployment__meta">
          {error.message}
          {/worker/i.test(error.message) ? " Start the worker service to read this machine." : null}
        </p>
        <MetricHistory source={history} />
      </div>
    );
  if (!data)
    return (
      <p className="deployment__meta">
        {server ? "Reading this server…" : "Reading this machine…"}
      </p>
    );
  const memoryPercent = data.memoryTotal > 0 ? (data.memoryUsed / data.memoryTotal) * 100 : 0;

  return (
    <div className="stats">
      <div className="stats-grid">
        <StatCard
          label="CPU"
          value={`${data.cpuPercent}%`}
          detail={`load ${data.loadAverage.toFixed(2)} · ${data.cores} cores`}
          percent={data.cpuPercent}
        />
        <StatCard
          label="Memory"
          value={gigabytes(data.memoryUsed)}
          detail={`of ${gigabytes(data.memoryTotal)}`}
          percent={memoryPercent}
        />
        <StatCard
          label="Disk"
          value={`${data.diskPercent}%`}
          detail={`${gigabytes(data.diskUsed)} of ${gigabytes(data.diskTotal)}`}
          percent={data.diskPercent}
        />
        <StatCard label="Uptime" value={days(data.uptimeSeconds)} detail={data.platform} />
      </div>

      <MetricHistory source={history} />
    </div>
  );
}
