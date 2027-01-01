"use client";

import { NOTIFICATION_EVENTS, type NotificationEvent } from "@enerthya/core/notification-events";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useFormDialogClose } from "@/components/ui/Dialog";
import { useFieldErrors } from "@/components/ui/field-errors";
import { notificationSchema } from "@/lib/validation/notification";
import { EventChoice } from "./EventChoice";

export function ChannelForm() {
  const router = useRouter();
  const closeDialog = useFormDialogClose();
  const fields = useFieldErrors<"name" | "type" | "url" | "to" | "events">();
  const ids = { name: useId(), type: useId(), url: useId(), to: useId(), toHint: useId() };
  const [name, setName] = useState("");
  const [type, setType] = useState<"discord" | "webhook" | "email">("discord");
  const [url, setUrl] = useState("");
  const [to, setTo] = useState("");
  const [events, setEvents] = useState<NotificationEvent[]>([...NOTIFICATION_EVENTS]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    fields.clear();

    const parsed = notificationSchema.safeParse(
      type === "email" ? { name, type, to, events } : { name, type, url, events },
    );
    if (!parsed.success) {
      fields.refuse(parsed.error);
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      setName("");
      setUrl("");
      setTo("");
      setEvents([...NOTIFICATION_EVENTS]);
      router.refresh();
      closeDialog?.();
    } finally {
      setSaving(false);
    }
  };

  const urlLabel = type === "discord" ? "Discord webhook URL" : "Endpoint URL";

  return (
    <form
      className="form server-form"
      ref={fields.form}
      noValidate
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={onSubmit}
    >
      <div className="server-form__row">
        <div className="field">
          <label className="field__label" htmlFor={ids.name}>
            Name
          </label>
          <input
            className="field__input"
            id={ids.name}
            {...fields.marks("name")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          {fields.message("name", "Name")}
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.type}>
            Type
          </label>
          <select
            className="field__input"
            id={ids.type}
            {...fields.marks("type")}
            value={type}
            onChange={(event) => setType(event.target.value as "discord" | "webhook" | "email")}
          >
            <option value="discord">Discord</option>
            <option value="webhook">Webhook</option>
            <option value="email">Email</option>
          </select>
          {fields.message("type", "Type")}
        </div>
      </div>

      {type === "email" ? (
        <div className="field">
          <label className="field__label" htmlFor={ids.to}>
            Send to
          </label>
          <input
            className="field__input"
            id={ids.to}
            {...fields.marks("to", ids.toHint)}
            type="email"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            placeholder="ops@example.com"
            autoCapitalize="none"
            spellCheck={false}
          />
          {fields.message("to", "Send to")}
          <p className="field__hint" id={ids.toHint}>
            One address per channel. The relay (ENERTHYA_SMTP_*) belongs to the install, not to this
            channel; without it the panel records the channel and the worker logs that it skipped
            the send.
          </p>
        </div>
      ) : (
        <div className="field">
          <label className="field__label" htmlFor={ids.url}>
            {urlLabel}
          </label>
          <input
            className="field__input"
            id={ids.url}
            {...fields.marks("url")}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://discord.com/api/webhooks/…"
            autoCapitalize="none"
            spellCheck={false}
          />
          {fields.message("url", urlLabel)}
        </div>
      )}

      <EventChoice
        chosen={events}
        onChange={setEvents}
        marks={fields.marks("events")}
        message={fields.message("events", "Report")}
      />

      <div className="form__actions">
        <button className="btn" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Add channel"}
        </button>
      </div>

      {error ? (
        <p className="status" role="alert">
          <strong>The panel refused the request.</strong>
          {error}
        </p>
      ) : null}
    </form>
  );
}
