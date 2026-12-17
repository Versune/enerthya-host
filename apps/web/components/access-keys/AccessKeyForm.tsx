"use client";

import { ACCESS_KEY_DAYS } from "@enerthya/core/access-key-days";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useFormDialogClose } from "@/components/ui/Dialog";
import { type AccessKeyInput, accessKeySchema } from "@/lib/validation/access-key";
import { firstIssue } from "@/lib/validation/auth";
import { CopyButton } from "./CopyButton";

const DAYS_LABEL: Record<AccessKeyInput["days"], string> = {
  7: "7 days",
  30: "30 days",
  90: "90 days",
  365: "1 year",
};

/** Outside the component, so a re-render does not call it again. */
const focusOnce = (heading: HTMLHeadingElement | null) => heading?.focus();

export function AccessKeyForm({ address }: { address: string }) {
  const router = useRouter();
  const closeDialog = useFormDialogClose();
  const ids = { name: useId(), days: useId(), deploy: useId() };
  const [name, setName] = useState("");
  const [days, setDays] = useState<number>(30);
  const [canDeploy, setCanDeploy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const parsed = accessKeySchema.safeParse({ name, days, canDeploy });
    if (!parsed.success) {
      setError(firstIssue(parsed.error));
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/access-keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await response.json().catch(() => ({}))) as { key?: string; error?: string };
      if (!response.ok || !body.key) {
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      setCreated(body.key);
      setName("");
      setCanDeploy(false);
      router.refresh();
    } catch {
      setError("The panel could not be reached.");
    } finally {
      setSaving(false);
    }
  };

  if (created) {
    const command = `claude mcp add --transport http enerthya ${address} --header "Authorization: Bearer ${created}"`;
    return (
      <section className="server-form" aria-labelledby={`${ids.name}-created`}>
        <h2
          className="section-head__title"
          id={`${ids.name}-created`}
          tabIndex={-1}
          ref={focusOnce}
        >
          Copy the key now.
        </h2>
        <p className="page__lede" role="status">
          This is the only time it is shown: the panel keeps a fingerprint, not the key. If it is
          lost, remove it and create another.
        </p>
        <dl className="hook">
          <dt className="label">Key</dt>
          <dd className="hook__value hook__value--copy">
            <code>{created}</code>
            <CopyButton text={created} label="Copy the key" />
          </dd>
          <dt className="label">Claude Code</dt>
          <dd className="hook__value hook__value--copy">
            <code>{command}</code>
            <CopyButton text={command} label="Copy the Claude Code command" />
          </dd>
        </dl>
        <p className="field__hint">
          For another assistant, add a remote MCP server with the address above and the header{" "}
          <code>Authorization: Bearer</code> followed by the key.
        </p>
        <div className="form__actions">
          <button
            className="btn"
            type="button"
            onClick={() => {
              setCreated(null);
              closeDialog?.();
            }}
          >
            I have copied it
          </button>
        </div>
      </section>
    );
  }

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
            placeholder="Claude on my laptop"
          />
        </div>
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
            ? "The assistant can replace what is running, up to 10 times an hour. It still cannot delete anything, change settings or read a stored secret. Prefer a short life for this key."
            : "Without it the key only reads."}
        </p>
      </div>

      <p className="status">
        <strong>Logs are read as they were written.</strong>
        If an application prints a password into its log, the assistant sees it, and so does the
        company that runs the assistant.
      </p>

      <div className="form__actions">
        <button className="btn" type="submit" disabled={saving}>
          {saving ? "Creating…" : "Create key"}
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
