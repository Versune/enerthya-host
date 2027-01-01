"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useFormDialogClose } from "@/components/ui/Dialog";
import { useFieldErrors } from "@/components/ui/field-errors";
import { type ProjectInput, projectSchema } from "@/lib/validation/project";

export function ProjectForm() {
  const router = useRouter();
  const closeDialog = useFormDialogClose();
  const fields = useFieldErrors<keyof ProjectInput>();
  const ids = { name: useId(), description: useId(), hint: useId() };

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    fields.clear();

    const parsed = projectSchema.safeParse({ name, description });
    if (!parsed.success) {
      fields.refuse(parsed.error);
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/projects", {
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
      setDescription("");
      router.refresh();
      closeDialog?.();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      className="form project-form"
      ref={fields.form}
      noValidate
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={onSubmit}
    >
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
          autoComplete="off"
        />
        {fields.message("name", "Name")}
      </div>

      <div className="field">
        <label className="field__label" htmlFor={ids.description}>
          Description
        </label>
        <input
          className="field__input"
          id={ids.description}
          {...fields.marks("description", ids.hint)}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          autoComplete="off"
        />
        {fields.message("description", "Description")}
        <p className="field__hint" id={ids.hint}>
          Optional. Production and staging are created with the project.
        </p>
      </div>

      <div className="form__actions">
        <button className="btn" type="submit" disabled={submitting}>
          {submitting ? "Creating…" : "Create project"}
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
