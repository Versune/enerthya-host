import { z } from "zod";

const bucket = z
  .string()
  .trim()
  .min(3, "Use at least 3 characters.")
  .max(63, "Use at most 63 characters.")
  .regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/, "Use lowercase letters, digits, dots and dashes.");

const endpoint = z
  .string()
  .trim()
  .url("Enter the endpoint URL.")
  .max(500)
  .refine(
    (value) => value.startsWith("https://") || value.startsWith("http://"),
    "Use an http:// or https:// endpoint.",
  );

export const storageProviderSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Use at least 2 characters.")
    .max(60, "Use at most 60 characters."),
  endpoint,
  region: z.string().trim().min(1).max(60).default("auto"),
  bucket,
  accessKeyId: z
    .string()
    .trim()
    .min(3, "Enter the access key id.")
    .max(200, "Use at most 200 characters."),
  secretAccessKey: z
    .string()
    .trim()
    .min(8, "Enter the secret access key.")
    .max(400, "Use at most 400 characters."),
});

export type StorageProviderInput = z.infer<typeof storageProviderSchema>;
