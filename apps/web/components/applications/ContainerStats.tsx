"use client";

import { useQuery } from "@tanstack/react-query";
import { MetricHistory } from "@/components/metrics/MetricHistory";

type Sample = { cpuPercent: number; memoryUsed: number; memoryLimit: number };

function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)} MB`;
}

/**
 * The container's CPU and memory: what it uses now, asked every ten seconds
 * while the page is open, and what it used before, which stays readable when
 * nothing is running.
 */
export function ContainerStats({ applicationId }: { applicationId: string }) {
  const { data, error } = useQuery<Sample>({
    queryKey: ["container-stats", applicationId],
    queryFn: async () => {
      const response = await fetch(`/api/applications/${applicationId}/stats`);
      const body = (await response.json().catch(() => ({}))) as Sample & { error?: string };
      if (!response.ok) throw new Error(body.error ?? `The panel answered ${response.status}.`);
      return body;
    },
    refetchInterval: 10_000,
  });

  return (
    <div className="stats">
      {error ? (
        <p className="deployment__meta stats__now">{error.message}</p>
      ) : (
        // The same rows while it waits, so the page does not move when it answers.
        <dl className="hook stats__now" aria-busy={!data}>
          <dt className="label">CPU</dt>
          <dd className="hook__value">{data ? `${data.cpuPercent}%` : "Reading…"}</dd>
          <dt className="label">Memory</dt>
          <dd className="hook__value">
            {data ? `${megabytes(data.memoryUsed)} of ${megabytes(data.memoryLimit)}` : "Reading…"}
          </dd>
        </dl>
      )}
      <MetricHistory source={`/api/applications/${applicationId}/metrics`} />
    </div>
  );
}
