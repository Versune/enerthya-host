"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function RemoveAccessKey({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    if (!confirm(`Remove "${name}"? Whatever uses this key stops reading the panel at once.`)) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/access-keys/${id}`, { method: "DELETE" });
      if (response.ok || response.status === 404) {
        router.refresh();
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? `The panel answered ${response.status}.`);
    } catch {
      setError("The panel could not be reached.");
    } finally {
      setPending(false);
    }
  };

  return (
    <span className="hook__rotate">
      <button
        className="btn btn--quiet"
        type="button"
        aria-label={`Remove ${name}`}
        onClick={remove}
        disabled={pending}
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      {error ? (
        <span className="form__error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
