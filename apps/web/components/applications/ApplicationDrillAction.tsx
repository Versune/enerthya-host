"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * Checks a finished backup by restoring it into throwaway volumes. It does not
 * stop or touch the application; the row shows the outcome once the worker has
 * finished.
 */
export function ApplicationDrillAction({
  backupId,
  disabled = false,
  label = "Drill backup",
}: {
  backupId: string;
  disabled?: boolean;
  label?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <button
        className="btn btn--quiet"
        type="button"
        disabled={pending || disabled}
        title="Restores this finished backup into throwaway volumes and compares every folder. The application is not touched."
        onClick={async () => {
          setPending(true);
          setError(null);
          try {
            const response = await fetch(`/api/application-backups/${backupId}/drill`, {
              method: "POST",
            });
            const body = (await response.json().catch(() => ({}))) as { error?: string };
            if (!response.ok) {
              setError(body.error ?? `The panel answered ${response.status}.`);
              return;
            }
            router.refresh();
          } catch {
            setError("The panel could not reach the queue.");
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? "Queuing…" : label}
      </button>
      {error ? (
        <span className="server__error" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}
