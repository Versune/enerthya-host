"use client";

import type { ServiceTemplate } from "@enerthya/core/templates";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { useMagnetic } from "@/lib/use-magnetic";
import { firstIssue } from "@/lib/validation/auth";
import { templateApplicationSchema } from "@/lib/validation/template";

type EnvironmentOption = { id: string; label: string };

export function TemplateForm({
  template,
  environments,
}: {
  template: ServiceTemplate;
  environments: EnvironmentOption[];
}) {
  const router = useRouter();
  const magnetic = useMagnetic<HTMLButtonElement>();
  const ids = { name: useId(), environment: useId() };
  const [name, setName] = useState(template.name);
  const [environmentId, setEnvironmentId] = useState(environments[0]?.id ?? "");
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(template.variables.map((variable) => [variable.key, ""])),
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const parsed = templateApplicationSchema.safeParse({ name, environmentId, variables: values });
    if (!parsed.success) {
      setError(firstIssue(parsed.error));
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(`/api/templates/${template.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = (await response.json().catch(() => ({}))) as {
        applicationId?: string;
        deploymentId?: string | null;
        warning?: string | null;
        error?: string;
      };
      if (!response.ok) {
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      if (!body.applicationId) {
        setError("The panel accepted the request but returned no application.");
        return;
      }
      if (body.deploymentId) {
        router.push(`/applications/${body.applicationId}`);
        router.refresh();
        return;
      }
      setCreatedId(body.applicationId);
      setNotice(
        body.warning ??
          "The application was created, but no deployment was queued. Press Deploy from Applications.",
      );
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="form server-form" noValidate onSubmit={onSubmit}>
      <div className="field">
        <label className="field__label" htmlFor={ids.name}>
          Name
        </label>
        <input
          className="field__input"
          id={ids.name}
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoComplete="off"
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor={ids.environment}>
          Environment
        </label>
        <select
          className="field__input"
          id={ids.environment}
          value={environmentId}
          onChange={(event) => setEnvironmentId(event.target.value)}
        >
          {environments.map((environment) => (
            <option key={environment.id} value={environment.id}>
              {environment.label}
            </option>
          ))}
        </select>
      </div>

      {template.variables.map((variable) => {
        const fieldId = `${template.id}-${variable.key}`;
        return (
          <div className="field" key={variable.key}>
            <label className="field__label" htmlFor={fieldId}>
              {variable.label}
              {variable.required ? " (required)" : ""}
            </label>
            <input
              className="field__input"
              id={fieldId}
              type={variable.secret ? "password" : "text"}
              value={values[variable.key] ?? ""}
              onChange={(event) =>
                setValues((current) => ({ ...current, [variable.key]: event.target.value }))
              }
              placeholder={variable.defaultValue ?? ""}
              autoComplete="off"
              spellCheck={false}
            />
            <p className="field__hint">
              {variable.key}
              {variable.help ? ` — ${variable.help}` : ""}
            </p>
          </div>
        );
      })}

      <div className="form__actions">
        <button
          ref={magnetic}
          className="btn magnetic"
          type="submit"
          disabled={submitting || createdId !== null}
        >
          {submitting ? "Creating…" : "Create and deploy"}
        </button>
      </div>

      {error ? (
        <p className="status" role="alert">
          <strong>The panel refused the request.</strong>
          {error}
        </p>
      ) : null}

      {notice ? (
        <p className="status" role="status">
          <strong>The application exists.</strong>
          {notice}
          {createdId ? (
            <>
              {" "}
              <Link href={`/applications/${createdId}`}>Open the application</Link>.
            </>
          ) : null}
        </p>
      ) : null}
    </form>
  );
}
