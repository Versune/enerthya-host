import { isAcceptableRepositoryUrl } from "@enerthya/core/git-url";
import { isPermittedMountSource } from "@enerthya/core/mounts";
import { z } from "zod";

export const applicationSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Use at least 2 characters.")
      .max(60, "Use at most 60 characters."),
    environmentId: z.string().min(1, "Choose an environment."),
    /**
     * The server the container runs on. Empty or absent means this machine,
     * which is what every row created before the picker existed means.
     */
    serverId: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value ? value : null)),
    sourceType: z.enum(["git", "image"]),
    /**
     * web answers HTTP; service is a background process with no port; compose
     * is a stack read from the repository's docker-compose.yml, where exactly
     * one service publishes a port.
     */
    kind: z.enum(["web", "service", "compose"]).default("web"),
    /**
     * Files a service reads from the host, mounted into the container. Kept
     * absolute and free of "..": the worker runs as root on the host, so a
     * path is exactly as powerful as the operator who typed it.
     */
    volumes: z
      .array(
        z.object({
          source: z
            .string()
            .trim()
            .startsWith("/", "Use an absolute host path.")
            .refine((value) => !value.includes(".."), "A mount path cannot contain ..")
            .refine(
              (value) => isPermittedMountSource(value),
              "That host path cannot be mounted into an application.",
            ),
          target: z
            .string()
            .trim()
            .startsWith("/", "Use an absolute container path.")
            .refine((value) => !value.includes(".."), "A mount path cannot contain .."),
        }),
      )
      .max(8, "Use at most 8 mounts.")
      .default([]),
    gitUrl: z
      .string()
      .trim()
      .optional()
      .transform((value) => value ?? "")
      .pipe(
        z.union([
          z.literal(""),
          z
            .url({ error: "Enter a valid repository URL." })
            .refine(
              isAcceptableRepositoryUrl,
              "Clone with https:// or ssh:// and keep credentials in the deploy key.",
            ),
          // git@github.com:owner/repo.git — the form a private repository
          // usually has, and not a URL.
          z
            .string()
            .regex(
              /^[a-z0-9._-]+@[a-z0-9.-]+:[A-Za-z0-9._/-]+$/,
              "Enter an https:// URL or an SSH address like git@github.com:owner/repo.git.",
            ),
        ]),
      ),
    dockerImage: z.string().trim().max(255).optional().or(z.literal("")),
    gitBranch: z.string().trim().min(1).max(120).default("main"),
    /**
     * A Compose stack builds each service from its own build key, so the form
     * does not ask for one; the row records the stack's strategy instead.
     */
    buildType: z.enum(["dockerfile", "nixpacks", "docker-compose"]).default("dockerfile"),
    port: z.coerce
      .number()
      .int("The port must be a whole number.")
      .min(1, "Use a port between 1 and 65535.")
      .max(65535, "Use a port between 1 and 65535."),
    healthcheckPath: z
      .string()
      .trim()
      .startsWith("/", "Start with /.")
      .max(200, "Use at most 200 characters.")
      .default("/"),
  })
  .superRefine((value, context) => {
    if (value.sourceType === "git" && !value.gitUrl) {
      context.addIssue({
        code: "custom",
        path: ["gitUrl"],
        message: "Enter the repository URL.",
      });
    }
    if (value.sourceType === "image" && !value.dockerImage) {
      context.addIssue({
        code: "custom",
        path: ["dockerImage"],
        message: "Enter the image reference.",
      });
    }
    // The stack is the repository's docker-compose.yml, so there is no image
    // reference to pull and no build type to choose.
    if (value.kind === "compose" && value.sourceType !== "git") {
      context.addIssue({
        code: "custom",
        path: ["sourceType"],
        message: "A Compose stack is read from the repository; choose the Git source.",
      });
    }
  })
  .transform((value) =>
    value.kind === "compose" ? { ...value, buildType: "docker-compose" as const } : value,
  );

export type ApplicationInput = z.infer<typeof applicationSchema>;
