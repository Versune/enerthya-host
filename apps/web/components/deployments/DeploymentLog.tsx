"use client";

import { useEffect, useState } from "react";

const LIVE_STATUSES = new Set(["queued", "building", "deploying", "healthcheck"]);

export function DeploymentLog({
  id,
  initial,
  status,
}: {
  id: string;
  initial: string | null;
  status: string;
}) {
  const [log, setLog] = useState(initial ?? "");
  const live = LIVE_STATUSES.has(status);

  useEffect(() => {
    if (!live) return;
    const source = new EventSource(`/api/deployments/${id}/log`);
    source.addEventListener("log", (event) => {
      try {
        setLog(JSON.parse((event as MessageEvent<string>).data) as string);
      } catch {
        // A malformed frame is not worth breaking the view over.
      }
    });
    return () => source.close();
  }, [id, live]);

  if (!log) {
    return (
      <p className="deployment-history__empty-log" role={live ? "status" : undefined}>
        {live ? "Waiting for log output…" : "No log was recorded for this attempt."}
      </p>
    );
  }

  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: Long logs must be scrollable from the keyboard.
    <section className="deployment-history__log" aria-label="Log output" tabIndex={0}>
      <pre>{log}</pre>
    </section>
  );
}
