"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * Restores one backup into a database beside the managed one. The button only
 * queues the work; the row shows the target and the result once the worker has
 * finished, because a restore outlives the request that started it.
 */
export function RestoreAction({
  backupId,
  mode = "restore",
}: {
  backupId: string;
  mode?: "restore" | "drop";
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const drop = mode === "drop";

  return (
    <span className="project__actions">
      <button
        className="btn btn--quiet"
        type="button"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setError(null);
          try {
            const response = await fetch(`/api/backups/${backupId}/restore`, {
              method: drop ? "DELETE" : "POST",
            });
            const body = (await response.json().catch(() => ({}))) as { error?: string };
            if (!response.ok) {
              setError(body.error ?? `The panel answered ${response.status}.`);
              return;
            }
            router.refresh();
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? (drop ? "Dropping…" : "Queueing…") : drop ? "Drop" : "Restore"}
      </button>
      {error ? (
        <span className="server__error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
