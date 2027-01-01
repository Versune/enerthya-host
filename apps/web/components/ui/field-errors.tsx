"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { z } from "zod";
import { fieldIssues } from "@/lib/validation/auth";

/**
 * What a form shows when its own check refuses it: every wrong field is marked
 * and says what is wrong by name, and the focus goes to the first one. What the
 * API answers is not about one field and stays in the form's own alert.
 */
export function useFieldErrors<Field extends string>() {
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});

  // After the render: the field is read together with the message it points to.
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  // Announced once: the other fields say theirs when somebody reaches them.
  const first = Object.keys(errors)[0];

  return {
    form,
    clear: () => setErrors({}),
    refuse: (error: z.ZodError) => setErrors(fieldIssues<Field>(error)),
    /** For the control: marks it, and points to its message and its hint. */
    marks: (field: Field, hintId?: string) => ({
      "aria-invalid": errors[field] ? (true as const) : undefined,
      "aria-describedby":
        [errors[field] ? `${id}-${field}` : null, hintId].filter(Boolean).join(" ") || undefined,
    }),
    /** For the place under the control. */
    message: (field: Field, label: string) =>
      errors[field] ? (
        <p
          className="field__error"
          id={`${id}-${field}`}
          role={first === field ? "alert" : undefined}
        >
          {label}: {errors[field]}
        </p>
      ) : null,
  };
}
