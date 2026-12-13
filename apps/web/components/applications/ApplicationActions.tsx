"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MagneticButton } from "@/components/motion-primitives/magnetic-button";

export function ApplicationActions({
  id,
  canRollback,
  mayHoldData,
}: {
  id: string;
  /** True when a deployment of this application reached `running`. */
  canRollback: boolean;
  /** Removing it asks what to do with its volumes first. */
  mayHoldData: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<"deploy" | "rollback" | "remove" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleteData, setDeleteData] = useState(false);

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
      <fieldset className="removal">
        <legend>Remove this application?</legend>
        <p className="field__hint">
          Its domains, variables and history go with it. Its data stays on the server, in Docker
          volumes labelled enerthya.application={id}, unless you choose to delete it.
        </p>
        <label className="removal__choice">
          <input
            type="checkbox"
            checked={deleteData}
            disabled={pending !== null}
            onChange={(event) => setDeleteData(event.target.checked)}
          />
          Also delete its data. This cannot be undone.
        </label>
        <div className="project__actions">
          <button
            className="btn btn--quiet"
            type="button"
            disabled={pending !== null}
            onClick={() => {
              setConfirming(false);
              setDeleteData(false);
              setError(null);
            }}
          >
            Cancel
          </button>
          <button
            className="btn btn--quiet btn--destructive"
            type="button"
            disabled={pending !== null}
            onClick={remove}
          >
            {pending === "remove"
              ? "Removing…"
              : deleteData
                ? "Remove application and data"
                : "Remove application"}
          </button>
        </div>
        {message ? <span className="server__note">{message}</span> : null}
        {error ? (
          <span className="server__error" role="alert">
            {error}
          </span>
        ) : null}
      </fieldset>
    );
  }

  return (
    <div className="project__actions">
      <MagneticButton>
        <button
          className="btn btn--quiet"
          type="button"
          disabled={pending !== null}
          onClick={() => {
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
      </MagneticButton>
      {canRollback ? (
        <button
          className="btn btn--quiet"
          type="button"
          disabled={pending !== null}
          title="Re-run the image of the last deployment that reached running"
          onClick={() => {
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
        className="btn btn--quiet"
        type="button"
        disabled={pending !== null}
        onClick={() => (mayHoldData ? setConfirming(true) : remove())}
      >
        {pending === "remove" ? "Removing…" : "Remove"}
      </button>
      {message ? <span className="server__note">{message}</span> : null}
      {error ? (
        <span className="server__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
