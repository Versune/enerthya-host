import { ACCESS_KEY_DAYS } from "@enerthya/core/access-key-days";
import { z } from "zod";

export const accessKeySchema = z.object({
  name: z.string().trim().min(2, "Use at least 2 characters.").max(60),
  /** Left out, the key only reads. */
  canDeploy: z.boolean().default(false),
  days: z.literal(ACCESS_KEY_DAYS, { error: "Choose how long the key works." }),
});

export type AccessKeyInput = z.infer<typeof accessKeySchema>;
