import { isValidCron } from "@enerthya/core/cron";
import { z } from "zod";

/** A named command run inside the application's container on a cron schedule. */
export const taskSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Use at least 2 characters.")
    .max(60, "Use at most 60 characters."),
  schedule: z
    .string()
    .trim()
    .refine(isValidCron, "Use a five-field cron expression in UTC, like 0 3 * * *."),
  command: z
    .string()
    .trim()
    .min(1, "Enter the command to run.")
    .max(500, "Use at most 500 characters."),
});

export type TaskInput = z.infer<typeof taskSchema>;
