"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useFormDialogClose } from "@/components/ui/Dialog";
import { firstIssue } from "@/lib/validation/auth";
import { taskSchema } from "@/lib/validation/task";

/** A named command and its cron schedule; the worker runs it in the container. */
export function ApplicationTaskForm({ applicationId }: { applicationId: string }) {
  const router = useRouter();
  const closeDialog = useFormDialogClose();
  const ids = { name: useId(), schedule: useId(), command: useId() };
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState("");
  const [command, setCommand] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  return (
    <form
      className="form server-form"
      noValidate
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={async (event) => {
        event.preventDefault();
        setError(null);
        const parsed = taskSchema.safeParse({ name, schedule, command });
        if (!parsed.success) {
          setError(firstIssue(parsed.error));
          return;
        }
        setSubmitting(true);
        try {
          const response = await fetch(`/api/applications/${applicationId}/tasks`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(parsed.data),
          });
          const body = (await response.json().catch(() => ({}))) as { error?: string };
          if (!response.ok) {
            setError(body.error ?? `The panel answered ${response.status}.`);
            return;
          }
          setName("");
          setCommand("");
          router.refresh();
          closeDialog?.();
        } finally {
          setSubmitting(false);
        }
      }}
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
            placeholder="Nightly cleanup"
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.schedule}>
            Schedule (cron, UTC)
          </label>
          <input
            className="field__input"
            id={ids.schedule}
            value={schedule}
            onChange={(event) => setSchedule(event.target.value)}
            placeholder="0 3 * * *"
            spellCheck={false}
            autoCapitalize="none"
          />
        </div>
      </div>
      <div className="field">
        <label className="field__label" htmlFor={ids.command}>
          Command
        </label>
        <input
          className="field__input"
          id={ids.command}
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          placeholder="node scripts/cleanup.js"
          spellCheck={false}
          autoCapitalize="none"
        />
        <p className="field__hint">
          Runs with sh inside the application&apos;s running container, like the web terminal.
        </p>
      </div>
      <div className="form__actions">
        <button className="btn" type="submit" disabled={submitting}>
          {submitting ? "Adding…" : "Add task"}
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
