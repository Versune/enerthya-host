"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RemovalPrompt } from "@/components/shell/RemovalPrompt";

export function DomainActions({
  applicationId,
  domainId,
  hostname,
}: {
  applicationId: string;
  domainId: string;
  hostname: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/applications/${applicationId}/domains/${domainId}`, {
        method: "DELETE",
      });
      if (response.ok) router.refresh();
      else setError(`The panel answered ${response.status}.`);
    } catch {
      setError("The panel did not answer.");
    } finally {
      setPending(false);
    }
  };

  if (confirming) {
    return (
      <RemovalPrompt
        title={`Remove ${hostname}?`}
        confirmLabel="Remove domain"
        pending={pending}
        error={error}
        onCancel={() => {
          setConfirming(false);
          setError(null);
        }}
        onConfirm={() => void remove()}
      >
        <p className="field__hint">
          It stops answering right away. The application keeps running, and the domain can be added
          again.
        </p>
      </RemovalPrompt>
    );
  }

  return (
    <button className="btn btn--quiet" type="button" onClick={() => setConfirming(true)}>
      Remove
    </button>
  );
}
