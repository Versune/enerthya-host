import type { ServiceTemplate } from "@enerthya/core/templates";
import { z } from "zod";

/**
 * The form and the route share this schema. `name` is optional so the API can
 * fall back to the template's own name; the form pre-fills it, so an empty
 * submission only reaches the API when a caller omits it on purpose.
 */
export const templateApplicationSchema = z.object({
  name: z
    .string()
    .trim()
    .max(60, "Use at most 60 characters.")
    .default("")
    .refine((value) => value.length === 0 || value.length >= 2, "Use at least 2 characters."),
  environmentId: z.string().min(1, "Choose an environment."),
  variables: z.record(z.string(), z.string().max(4096, "Use at most 4096 characters.")).default({}),
});

export type TemplateApplicationInput = z.infer<typeof templateApplicationSchema>;

export type ResolvedTemplateVariables =
  | { ok: true; values: { key: string; value: string }[] }
  | { ok: false; error: string };

/**
 * Turns the submitted fields into the variables to store. Unknown keys are
 * refused rather than stored, so a caller cannot use a template as a way to
 * write arbitrary environment variables past the catalog. A declared variable
 * with no value and no default is omitted; a required one fails.
 */
export function resolveTemplateVariables(
  template: ServiceTemplate,
  submitted: Record<string, string>,
): ResolvedTemplateVariables {
  const declared = new Set(template.variables.map((variable) => variable.key));
  for (const key of Object.keys(submitted)) {
    if (!declared.has(key)) {
      return { ok: false, error: `${key} is not a variable of the ${template.name} template.` };
    }
  }

  const values: { key: string; value: string }[] = [];
  for (const variable of template.variables) {
    const supplied = submitted[variable.key] ?? "";
    if (supplied.trim().length > 0) {
      values.push({ key: variable.key, value: supplied });
      continue;
    }
    if (variable.defaultValue !== undefined) {
      values.push({ key: variable.key, value: variable.defaultValue });
      continue;
    }
    if (variable.required) return { ok: false, error: `${variable.label} is required.` };
  }

  return { ok: true, values };
}
