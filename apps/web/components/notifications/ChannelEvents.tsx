"use client";

import type { NotificationEvent } from "@enerthya/core/notification-events";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { EventChoice } from "./EventChoice";

/** Changes what an existing channel hears about, without touching its address. */
export function ChannelEvents({
  id,
  name,
  events,
}: {
  id: string;
  name: string;
  events: NotificationEvent[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(events);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/notifications/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: chosen }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError("The panel could not be reached.");
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <button
        className="btn btn--quiet"
        type="button"
        aria-label={`Change what ${name} reports`}
        onClick={() => {
          setChosen(events);
          setError(null);
          setOpen(true);
        }}
      >
        Change
      </button>
    );
  }
  return (
    <div className="form">
      <EventChoice chosen={chosen} onChange={setChosen} />
      {error ? (
        <p className="server__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="form__actions">
        <button className="btn" type="button" disabled={saving} onClick={save}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button className="btn btn--quiet" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
