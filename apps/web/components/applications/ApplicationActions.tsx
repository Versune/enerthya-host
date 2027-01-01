"use client";

import { listNames } from "@enerthya/core/list-names";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { RemovalPrompt } from "@/components/shell/RemovalPrompt";

export function ApplicationActions({
  id,
  name,
  hostnames,
  canRollback,
  mayHoldData,
}: {
  id: string;
  name: string;
  /** The domains that stop answering when it is removed. */
  hostnames: string[];
  /** True when a deployment of this application reached `running`. */
  canRollback: boolean;
  /** Removing it also asks what to do with its volumes. */
  mayHoldData: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<"deploy" | "rollback" | "remove" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleteData, setDeleteData] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);

  const post = async (path: string, method: "POST" | "DELETE", ok: string) => {
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(path, { method });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      setMessage(ok);
      router.refresh();
    } finally {
      setPending(null);
    }
  };

  const remove = () => {
    setPending("remove");
    void post(`/api/applications/${id}${deleteData ? "?data=delete" : ""}`, "DELETE", "Removed.");
  };

  if (confirming) {
    return (
      <RemovalPrompt
        title={`Remove ${name}?`}
        confirmLabel={deleteData ? "Remove application and data" : "Remove application"}
        pending={pending !== null}
        error={error}
        onCancel={() => {
          flushSync(() => {
            setConfirming(false);
            setDeleteData(false);
            setError(null);
          });
          removeButton.current?.focus();
        }}
        onConfirm={remove}
      >
        <p className="field__hint">
          {hostnames.length > 0
            ? `It stops now, and ${listNames(hostnames)} stops answering. `
            : "It stops now. "}
          Its domains, variables and history go with it.
          {mayHoldData
            ? ` Its data stays on the server, in Docker volumes labelled enerthya.application=${id}, unless you choose to delete it.`
            : null}
        </p>
        {mayHoldData ? (
          <label className="removal__choice">
            <input
              type="checkbox"
              checked={deleteData}
              disabled={pending !== null}
              onChange={(event) => setDeleteData(event.target.checked)}
            />
            Also delete its data. This cannot be undone.
          </label>
        ) : null}
      </RemovalPrompt>
    );
  }

  return (
    <div className="project__actions">
      <button
        className="btn btn--quiet"
        type="button"
        aria-disabled={pending !== null}
        onClick={() => {
          if (pending) return;
          setPending("deploy");
          void post(
            `/api/applications/${id}/deploy`,
            "POST",
            "Queued. The worker picks it up next.",
          );
        }}
      >
        {pending === "deploy" ? "Queueing…" : "Deploy"}
      </button>
      {canRollback ? (
        <button
          className="btn btn--quiet"
          type="button"
          aria-disabled={pending !== null}
          title="Re-run the image of the last deployment that reached running"
          onClick={() => {
            if (pending) return;
            setPending("rollback");
            void post(
              `/api/applications/${id}/rollback`,
              "POST",
              "Rollback queued: the last image that reached running.",
            );
          }}
        >
          {pending === "rollback" ? "Queueing…" : "Roll back"}
        </button>
      ) : null}
      <button
        ref={removeButton}
        className="btn btn--quiet"
        type="button"
        aria-disabled={pending !== null}
        onClick={() => {
          if (pending) return;
          setMessage(null);
          setError(null);
          setConfirming(true);
        }}
      >
        Remove
      </button>
      {/* Always here, so a screen reader hears the text arrive. */}
      <span className="server__note" role="status">
        {message}
      </span>
      {error ? (
        <span className="server__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
