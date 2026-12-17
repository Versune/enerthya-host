"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function ApplicationTaskActions({
  taskId,
  name,
  enabled,
}: {
  taskId: string;
  name: string;
  enabled: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (label: string, path: string, init: RequestInit) => {
    setPending(label);
    setError(null);
    try {
      const response = await fetch(path, init);
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      router.refresh();
    } finally {
      setPending(null);
    }
  };

  return (
    <span className="project__actions">
      <button
        className="btn btn--quiet"
        type="button"
        disabled={pending !== null || !enabled}
        onClick={() => void act("run", `/api/application-tasks/${taskId}/run`, { method: "POST" })}
      >
        {pending === "run" ? "Queueing…" : "Run now"}
      </button>
      <button
        className="btn btn--quiet"
        type="button"
        disabled={pending !== null}
        onClick={() =>
          void act("toggle", `/api/application-tasks/${taskId}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ enabled: !enabled }),
          })
        }
      >
        {pending === "toggle" ? "Saving…" : enabled ? "Disable" : "Enable"}
      </button>
      <button
        className="btn btn--quiet"
        type="button"
        disabled={pending !== null}
        onClick={() => {
          if (!window.confirm(`Remove the task "${name}"?`)) return;
          void act("remove", `/api/application-tasks/${taskId}`, { method: "DELETE" });
        }}
      >
        {pending === "remove" ? "Removing…" : "Remove"}
      </button>
      {error ? (
        <span className="server__error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
