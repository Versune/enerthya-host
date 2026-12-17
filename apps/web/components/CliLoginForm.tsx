"use client";

import { ACCESS_KEY_DAYS } from "@enerthya/core/access-key-days";
import { Terminal } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { firstIssue } from "@/lib/validation/auth";
import { type CliLoginAuthorizeInput, cliLoginAuthorizeSchema } from "@/lib/validation/cli-login";

const DAYS_LABEL: Record<CliLoginAuthorizeInput["days"], string> = {
  7: "7 days",
  30: "30 days",
  90: "90 days",
  365: "1 year",
};

export function CliLoginForm({ callback, state }: { callback: string; state: string }) {
  const ids = { days: useId(), deploy: useId() };
  const [days, setDays] = useState<number>(30);
  const [canDeploy, setCanDeploy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const parsed = cliLoginAuthorizeSchema.safeParse({ callback, state, canDeploy, days });
    if (!parsed.success) {
      setError(firstIssue(parsed.error));
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/cli/authorize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await response.json().catch(() => ({}))) as {
        redirect?: string;
        error?: string;
      };
      if (!response.ok || !body.redirect) {
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      window.location.assign(body.redirect);
    } catch {
      setError("The panel could not be reached.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="form"
      noValidate
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={onSubmit}
    >
      <div className="field">
        <label className="field__label" htmlFor={ids.days}>
          Works for
        </label>
        <select
          className="field__input"
          id={ids.days}
          value={days}
          onChange={(event) => setDays(Number(event.target.value))}
        >
          {ACCESS_KEY_DAYS.map((choice) => (
            <option key={choice} value={choice}>
              {DAYS_LABEL[choice]}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <div className="field field--inline">
          <input
            id={ids.deploy}
            type="checkbox"
            checked={canDeploy}
            aria-describedby={`${ids.deploy}-hint`}
            onChange={(event) => setCanDeploy(event.target.checked)}
          />
          <label className="field__label" htmlFor={ids.deploy}>
            Can deploy and roll back
          </label>
        </div>
        <p className="field__hint" id={`${ids.deploy}-hint`}>
          {canDeploy
            ? "The CLI can replace what is running, up to 10 times an hour. It still cannot delete anything, change settings or read a stored secret. Prefer a short life for this key."
            : "Without it the key only reads."}
        </p>
      </div>

      <div className="form__actions">
        <button className="btn" type="submit" disabled={saving}>
          <Terminal size={16} strokeWidth={1.75} aria-hidden />
          {saving ? "Authorizing…" : "Authorize CLI"}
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
