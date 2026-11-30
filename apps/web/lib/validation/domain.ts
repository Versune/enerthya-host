import { isValidHostname } from "@enerthya/core/hostname";
import { z } from "zod";

export const domainSchema = z.object({
  hostname: z
    .string()
    .trim()
    .toLowerCase()
    .min(4, "Enter a domain.")
    .max(253, "Use at most 253 characters.")
    .refine(isValidHostname, "Use a domain like app.example.com, without a scheme or path."),
});

export type DomainInput = z.infer<typeof domainSchema>;
