"use client";

import { listNames } from "@enerthya/core/list-names";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { RemovalPrompt } from "@/components/shell/RemovalPrompt";

export function ProjectActions({
  id,
  name,
  applications,
  databases,
}: {
  id: string;
  name: string;
  /** What goes away with the project, by name. */
  applications: string[];
  databases: string[];
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const empty = applications.length === 0 && databases.length === 0;

  const remove = async () => {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      router.refresh();
    } catch {
      setError("The panel did not answer.");
    } finally {
      setPending(false);
    }
  };

  if (confirming) {
    return (
      <RemovalPrompt
        title={`Remove ${name} and everything in it?`}
        confirmLabel="Remove project"
        typed={name}
        pending={pending}
        error={error}
        onCancel={() => {
          flushSync(() => {
            setConfirming(false);
            setError(null);
          });
          removeButton.current?.focus();
        }}
        onConfirm={() => void remove()}
      >
        {applications.length > 0 ? (
          <p className="field__hint">
            {listNames(applications)} {applications.length === 1 ? "stops" : "stop"} now.
          </p>
        ) : null}
        {databases.length > 0 ? (
          <p className="field__hint">
            {listNames(databases)} {databases.length === 1 ? "is" : "are"} deleted with the data and
            every backup. This cannot be undone.
          </p>
        ) : null}
      </RemovalPrompt>
    );
  }

  return (
    <div className="project__actions">
      <button
        ref={removeButton}
        className="btn btn--quiet"
        type="button"
        aria-disabled={pending}
        onClick={() => {
          if (pending) return;
          // An empty project has nothing to lose.
          if (empty) void remove();
          else setConfirming(true);
        }}
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      {error ? (
        <span className="server__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
