"use client";

import {
  NOTIFICATION_EVENTS,
  type NotificationEvent,
  notificationEventLabel,
} from "@enerthya/core/notification-events";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { firstIssue } from "@/lib/validation/auth";
import { notificationSchema } from "@/lib/validation/notification";

export function ChannelForm() {
  const router = useRouter();
  const ids = { name: useId(), type: useId(), url: useId(), to: useId(), events: useId() };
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

    const parsed = notificationSchema.safeParse(
      type === "email" ? { name, type, to, events } : { name, type, url, events },
    );
    if (!parsed.success) {
      setError(firstIssue(parsed.error));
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
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="form server-form"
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
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.type}>
            Type
          </label>
          <select
            className="field__input"
            id={ids.type}
            value={type}
            onChange={(event) => setType(event.target.value as "discord" | "webhook" | "email")}
          >
            <option value="discord">Discord</option>
            <option value="webhook">Webhook</option>
            <option value="email">Email</option>
          </select>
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
            type="email"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            placeholder="ops@example.com"
            autoCapitalize="none"
            spellCheck={false}
          />
          <p className="field__hint">
            One address per channel. The relay (ENERTHYA_SMTP_*) belongs to the install, not to this
            channel; without it the panel records the channel and the worker logs that it skipped
            the send.
          </p>
        </div>
      ) : (
        <div className="field">
          <label className="field__label" htmlFor={ids.url}>
            {type === "discord" ? "Discord webhook URL" : "Endpoint URL"}
          </label>
          <input
            className="field__input"
            id={ids.url}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://discord.com/api/webhooks/…"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
      )}

      <fieldset className="field">
        <legend className="field__label">Report</legend>
        {NOTIFICATION_EVENTS.map((event) => (
          <div className="field field--inline" key={event}>
            <input
              id={`${ids.events}-${event}`}
              type="checkbox"
              checked={events.includes(event)}
              onChange={(change) =>
                setEvents((chosen) =>
                  change.target.checked
                    ? [...chosen, event]
                    : chosen.filter((other) => other !== event),
                )
              }
            />
            <label className="field__label" htmlFor={`${ids.events}-${event}`}>
              {notificationEventLabel(event)}
            </label>
          </div>
        ))}
        <p className="field__hint">
          A backup that keeps failing and a domain that stays down are reported once a day until
          they work again.
        </p>
      </fieldset>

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
