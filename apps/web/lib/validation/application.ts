import { dataPathRefusal, MAX_DATA_PATHS } from "@enerthya/core/data-paths";
import { isAcceptableRepositoryUrl } from "@enerthya/core/git-url";
import { isValidHostname } from "@enerthya/core/hostname";
import { isPermittedMountSource } from "@enerthya/core/mounts";
import {
  DEFAULT_CPUS,
  DEFAULT_MEMORY_MB,
  MAX_CPUS,
  MAX_MEMORY_MB,
  MIN_CPUS,
  MIN_MEMORY_MB,
} from "@enerthya/core/resources";
import { z } from "zod";

/** The chosen source needs its own address, at creation and on every edit. */
function requireSource(
  value: { sourceType: "git" | "image"; gitUrl: string; dockerImage?: string },
  context: z.RefinementCtx,
): void {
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
}

/** One folder has one owner: a second mount on it would hide the first. */
function refuseRepeatedFolders(
  value: { dataPaths: string[]; volumes: { target: string }[] },
  context: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  for (const path of [...value.dataPaths, ...value.volumes.map((volume) => volume.target)]) {
    if (seen.has(path)) {
      context.addIssue({
        code: "custom",
        path: ["dataPaths"],
        message: `${path} is listed twice.`,
      });
    }
    seen.add(path);
  }
}

const applicationFields = z.object({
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
  memoryMb: z.coerce
    .number("Enter the memory in MB.")
    .int("Enter the memory as a whole number of MB.")
    .min(MIN_MEMORY_MB, `Give the container at least ${MIN_MEMORY_MB} MB of memory.`)
    .max(MAX_MEMORY_MB, `Use at most ${MAX_MEMORY_MB} MB of memory.`)
    .default(DEFAULT_MEMORY_MB),
  cpus: z.coerce
    .number("Enter how many CPUs.")
    .min(MIN_CPUS, `Give the container at least ${MIN_CPUS} of a CPU.`)
    .max(MAX_CPUS, `Use at most ${MAX_CPUS} CPUs.`)
    .default(DEFAULT_CPUS),
  /** Folders in the container kept in a volume across deployments. */
  dataPaths: z
    .array(
      z
        .string()
        .trim()
        .superRefine((value, context) => {
          const refusal = dataPathRefusal(value);
          if (refusal) context.addIssue({ code: "custom", message: `${value}: ${refusal}` });
        }),
    )
    .max(MAX_DATA_PATHS, `Use at most ${MAX_DATA_PATHS} data folders.`)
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
  /** Host the registry credentials belong to; blank derives it from the image. */
  registryHost: z
    .string()
    .trim()
    .max(253, "Use at most 253 characters.")
    .regex(
      /^$|^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)(?::[0-9]{1,5})?$|^https:\/\/index\.docker\.io\/v1\/$/,
      "Use a registry host like ghcr.io or registry.example.com:5000, without a path.",
    )
    .optional()
    .default(""),
  registryUsername: z
    .string()
    .trim()
    .max(255, "Use at most 255 characters.")
    .optional()
    .default(""),
  registryToken: z.string().trim().max(4096, "The token is too long.").optional().default(""),
  gitBranch: z.string().trim().min(1).max(120).default("main"),
  /**
   * A Compose stack builds each service from its own build key, so the form
   * does not ask for one; the row records the stack's strategy instead.
   */
  buildType: z.enum(["dockerfile", "nixpacks", "docker-compose", "railpack"]).default("dockerfile"),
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
});

export const applicationSchema = applicationFields
  .superRefine((value, context) => {
    requireSource(value, context);
    refuseRepeatedFolders(value, context);
    if (value.kind === "compose" && value.dataPaths.length > 0) {
      context.addIssue({
        code: "custom",
        path: ["dataPaths"],
        message: "A Compose stack declares its volumes in docker-compose.yml.",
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
    if (value.sourceType === "image") {
      if (value.registryUsername && !value.registryToken) {
        context.addIssue({
          code: "custom",
          path: ["registryToken"],
          message: "Enter the registry token.",
        });
      }
      if (value.registryToken && !value.registryUsername) {
        context.addIssue({
          code: "custom",
          path: ["registryUsername"],
          message: "Enter the registry username too.",
        });
      }
    }
  })
  .transform((value) =>
    value.kind === "compose" ? { ...value, buildType: "docker-compose" as const } : value,
  );

export type ApplicationInput = z.infer<typeof applicationSchema>;
export type BuildType = ApplicationInput["buildType"];

/**
 * What can change after creation. The environment, the server and the kind are
 * fixed: containers, networks and domains already exist under them. Every field
 * is required, so a partial body cannot reset the ones it leaves out.
 */
export const applicationSettingsSchema = z
  .object({
    name: applicationFields.shape.name,
    sourceType: applicationFields.shape.sourceType,
    gitUrl: applicationFields.shape.gitUrl,
    dockerImage: applicationFields.shape.dockerImage,
    registryHost: applicationFields.shape.registryHost.unwrap().optional(),
    registryUsername: applicationFields.shape.registryUsername.unwrap().optional(),
    registryToken: applicationFields.shape.registryToken.unwrap().optional(),
    gitBranch: applicationFields.shape.gitBranch.unwrap(),
    buildType: applicationFields.shape.buildType.unwrap(),
    port: applicationFields.shape.port,
    healthcheckPath: applicationFields.shape.healthcheckPath.unwrap(),
    volumes: applicationFields.shape.volumes.unwrap(),
    dataPaths: applicationFields.shape.dataPaths.unwrap(),
    memoryMb: applicationFields.shape.memoryMb.unwrap(),
    cpus: applicationFields.shape.cpus.unwrap(),
    logRetentionDays: z.coerce
      .number("Enter the number of days.")
      .int("Enter a whole number of days.")
      .min(0, "Use 0 to keep logs, or a number of days.")
      .max(90, "Keep logs for at most 90 days.")
      .default(7),
    previewsEnabled: z.boolean().default(false),
    scanOnDeploy: z.boolean().default(false),
    previewDomain: z
      .string()
      .trim()
      .toLowerCase()
      .max(253, "Use at most 253 characters.")
      .optional()
      .default("")
      .refine(
        (value) => value === "" || isValidHostname(value),
        "Use a base hostname like previews.example.com, without a scheme or path.",
      ),
  })
  .superRefine((value, context) => {
    requireSource(value, context);
    refuseRepeatedFolders(value, context);
    if (value.registryToken && !value.registryUsername) {
      context.addIssue({
        code: "custom",
        path: ["registryUsername"],
        message: "Enter the registry username too.",
      });
    }
    if (value.previewsEnabled && !value.previewDomain) {
      context.addIssue({
        code: "custom",
        path: ["previewDomain"],
        message: "Enter the base domain previews use, like previews.example.com.",
      });
    }
  });

export type ApplicationSettingsInput = z.infer<typeof applicationSettingsSchema>;
