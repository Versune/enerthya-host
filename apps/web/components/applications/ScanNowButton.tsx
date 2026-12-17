"use client";

import { ScanSearch } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

/** Queues one vulnerability scan and reloads once the panel accepts it. */
export function ScanNowButton({ applicationId }: { applicationId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <button
        className="btn btn--quiet"
        type="button"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          setError(null);
          try {
            const response = await fetch(`/api/applications/${applicationId}/scan`, {
              method: "POST",
            });
            const body = (await response.json().catch(() => ({}))) as { error?: string };
            if (!response.ok) {
              setError(body.error ?? `The panel answered ${response.status}.`);
              return;
            }
            router.refresh();
          } catch {
            setError("The panel could not be reached. Nothing was queued.");
          } finally {
            setPending(false);
          }
        }}
      >
        <ScanSearch size={16} strokeWidth={1.75} aria-hidden />
        {pending ? "Queueing…" : "Scan image now"}
      </button>
      {error ? (
        <p className="status" role="alert">
          <strong>The scan was not queued.</strong>
          {error}
        </p>
      ) : null}
    </>
  );
}
