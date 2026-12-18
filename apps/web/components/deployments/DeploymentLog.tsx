"use client";

import { useEffect, useState } from "react";
import { deploymentInProgress } from "@/lib/in-progress";

export function DeploymentLog({
  id,
  initial,
  status,
}: {
  id: string;
  initial: string | null;
  status: string;
}) {
  const [streamed, setStreamed] = useState(initial ?? "");
  const live = deploymentInProgress(status);
  // Once it settles the stream closes, so the stored log is the complete one.
  const log = live ? streamed : (initial ?? streamed);

  useEffect(() => {
    if (!live) return;
    const source = new EventSource(`/api/deployments/${id}/log`);
    source.addEventListener("log", (event) => {
      try {
        setStreamed(JSON.parse((event as MessageEvent<string>).data) as string);
      } catch {
        // A malformed frame is not worth breaking the view over.
      }
    });
    return () => source.close();
  }, [id, live]);

  if (!log) {
    return (
      <p className="deployment-history__empty-log" role={live ? "status" : undefined}>
        {live ? "Waiting for log output…" : "No log is available for this attempt."}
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
