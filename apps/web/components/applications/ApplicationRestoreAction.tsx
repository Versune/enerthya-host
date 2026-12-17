"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * Replaces the application's data folders with one verified backup. The
 * containers stop during the swap, so the button asks first; the row shows the
 * outcome once the worker has finished.
 */
export function ApplicationRestoreAction({ backupId }: { backupId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <span className="project__actions">
      <button
        className="btn btn--quiet"
        type="button"
        disabled={pending}
        onClick={async () => {
          if (
            !window.confirm(
              "Replace the application's data folders with this backup? Its containers stop while the archive is restored.",
            )
          ) {
            return;
          }
          setPending(true);
          setError(null);
          try {
            const response = await fetch(`/api/application-backups/${backupId}/restore`, {
              method: "POST",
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
        {pending ? "Queueing…" : "Restore data"}
      </button>
      {error ? (
        <span className="server__error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
