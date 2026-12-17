import { isLoopbackCallbackUrl, isValidCliLoginState } from "@enerthya/core/cli-login";
import { z } from "zod";
import { accessKeySchema } from "./access-key";

export const cliLoginAuthorizeSchema = accessKeySchema.omit({ name: true }).extend({
  callback: z
    .string()
    .trim()
    .refine(isLoopbackCallbackUrl, "Use this command on the machine running the CLI."),
  state: z.string().trim().refine(isValidCliLoginState, "This login link is invalid."),
});

export type CliLoginAuthorizeInput = z.infer<typeof cliLoginAuthorizeSchema>;

export const cliLoginTokenSchema = z.object({ code: z.string().trim().min(1).max(200) });
