import { randomBytes, randomUUID } from "node:crypto";
import { decryptSecret, encryptSecret } from "@enerthya/core/crypto";
import { generateDeployKey, publicKeyFromPrivate } from "@enerthya/core/deploy-key";
import { isPermittedMountSource } from "@enerthya/core/mounts";
import { enqueueApplicationRemoval } from "@enerthya/core/queue";
import { toSlug } from "@enerthya/core/slug";
import { bindMountRefusal, targetRefusal } from "@enerthya/core/target";
import {
  type ApplicationSummary,
  applicationInOrganization,
  applicationSlugTaken,
  countApplications,
  type DeployHook,
  environmentBelongsTo,
  findServer,
  getDb,
  insertApplication,
  removeApplication,
  selectApplication,
  selectApplications,
  selectDeployHook,
  setWebhookSecret,
  updateApplicationSettings,
} from "@enerthya/db";
import { QueueUnavailableError } from "./databases";
import { MAX_APPLICATIONS_PER_ORGANIZATION, QuotaExceededError } from "./quota";
import type { ApplicationSettingsInput, BuildType } from "./validation/application";

export type ApplicationRow = ApplicationSummary;

/** The chosen server is not one this application can be placed on. */
export class PlacementError extends Error {}

/** The new settings do not fit what this application already is. */
export class SettingsError extends Error {}

/** A deployment of this application is using the settings right now. */
export class ApplicationBusyError extends Error {}

export function listApplications(organizationId: string): Promise<ApplicationRow[]> {
  return selectApplications(getDb(), organizationId);
}

export function getApplication(
  organizationId: string,
  applicationId: string,
): Promise<ApplicationRow | null> {
  return selectApplication(getDb(), organizationId, applicationId);
}

async function uniqueSlug(environmentId: string, name: string): Promise<string> {
  const base = toSlug(name) || "app";
  for (let suffix = 1; suffix <= 20; suffix += 1) {
    const candidate = suffix === 1 ? base : `${base}-${suffix}`;
    if (!(await applicationSlugTaken(getDb(), environmentId, candidate))) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export async function createApplication(
  organizationId: string,
  input: {
    name: string;
    environmentId: string;
    /** The host to run on; null or absent means this machine. */
    serverId?: string | null;
    sourceType: "git" | "image";
    kind: "web" | "service" | "compose";
    volumes: { source: string; target: string }[];
    /** Folders in the container kept in a volume; absent means none. */
    dataPaths?: string[];
    /** Automatic backup interval in hours; null/undefined means off. */
    backupIntervalHours?: number | null;
    /** How many automatic backups to keep. */
    backupRetentionDays?: number | null;
    /** Absent means the defaults of core/resources. */
    memoryMb?: number;
    cpus?: number;
    gitUrl?: string;
    dockerImage?: string;
    registryHost?: string;
    registryUsername?: string;
    registryToken?: string;
    gitBranch: string;
    buildType: BuildType;
    port: number;
    healthcheckPath: string;
  },
): Promise<string> {
  const db = getDb();
  if (!(await environmentBelongsTo(db, organizationId, input.environmentId))) {
    throw new Error("That environment is not part of this organization");
  }
  if ((await countApplications(db, organizationId)) >= MAX_APPLICATIONS_PER_ORGANIZATION) {
    throw new QuotaExceededError(
      `This organization already has ${MAX_APPLICATIONS_PER_ORGANIZATION} applications.`,
    );
  }

  // The posted id is never trusted: it must be a row of this organization,
  // and a remote row must carry a recent successful probe. The worker repeats
  // the connection itself; this only refuses a choice that cannot work.
  let serverId: string | null = null;
  if (input.serverId) {
    const server = await findServer(db, organizationId, input.serverId);
    if (!server) throw new PlacementError("That server is not part of this organization");
    const refusal = targetRefusal(server);
    if (refusal) throw new PlacementError(refusal);
    const mountRefusal = bindMountRefusal(input.volumes, !server.isLocal);
    if (mountRefusal) throw new PlacementError(mountRefusal);
    serverId = server.id;
  }

  const imageSource = input.sourceType === "image";
  const registryUsername = imageSource ? input.registryUsername?.trim() || null : null;
  const registryToken = imageSource ? input.registryToken?.trim() || null : null;
  if (imageSource && registryUsername && !registryToken) {
    throw new PlacementError("Enter the registry token.");
  }
  if (imageSource && registryToken && !registryUsername) {
    throw new PlacementError("Enter the registry username too.");
  }
  return insertApplication(db, {
    id: randomUUID(),
    environmentId: input.environmentId,
    serverId,
    name: input.name,
    slug: await uniqueSlug(input.environmentId, input.name),
    sourceType: input.sourceType,
    kind: input.kind,
    volumes: input.volumes.length > 0 ? input.volumes : null,
    dataPaths: input.dataPaths?.length ? input.dataPaths : null,
    backupIntervalHours: input.backupIntervalHours ?? null,
    backupRetentionDays: input.backupRetentionDays ?? null,
    memoryMb: input.memoryMb,
    cpuMillis: input.cpus === undefined ? undefined : Math.round(input.cpus * 1000),
    gitUrl: input.sourceType === "git" ? (input.gitUrl ?? null) : null,
    gitBranch: input.gitBranch,
    dockerImage: imageSource ? (input.dockerImage ?? null) : null,
    registryHost: imageSource ? input.registryHost?.trim() || null : null,
    registryUsername,
    registryTokenEncrypted: registryToken ? encryptSecret(registryToken) : null,
    buildType: input.buildType,
    port: input.port,
    healthcheckPath: input.healthcheckPath,
    webhookSecret: null,
    webhookSecretEncrypted: encryptSecret(randomBytes(32).toString("hex")),
    deployKeyEncrypted:
      input.sourceType === "git" ? encryptSecret(generateDeployKey().privateKey) : null,
  });
}

/**
 * Changes how the next deployment is built and checked. The running container
 * is not touched. Returns false when the application is not this organization's.
 */
export async function updateApplication(
  organizationId: string,
  id: string,
  input: ApplicationSettingsInput,
): Promise<boolean> {
  const db = getDb();
  const current = await selectApplication(db, organizationId, id);
  if (!current) return false;

  if (current.kind === "compose" && input.sourceType !== "git") {
    throw new SettingsError(
      "A Compose stack is read from the repository; it cannot deploy an image.",
    );
  }
  if (current.kind !== "compose" && input.buildType === "docker-compose") {
    throw new SettingsError("Only a Compose stack builds from docker-compose.yml.");
  }
  if (current.kind === "compose" && input.dataPaths.length > 0) {
    throw new SettingsError("A Compose stack declares its volumes in docker-compose.yml.");
  }
  if (input.volumes.length > 0) {
    if (current.kind !== "service") {
      throw new SettingsError("Only a background service can mount host paths.");
    }
    // The id exists now, so the worker's rule can be applied here instead of
    // storing a path that would fail the next deployment.
    const refused = input.volumes.find((volume) => !isPermittedMountSource(volume.source, id));
    if (refused) {
      throw new SettingsError(
        `${refused.source} cannot be mounted. Only paths under /data/enerthya/apps/${id}/ are allowed; other host paths are denied by default.`,
      );
    }
    const remoteRefusal = bindMountRefusal(input.volumes, current.serverIsLocal === false);
    if (remoteRefusal) throw new SettingsError(remoteRefusal);
  }

  const isGit = input.sourceType === "git";
  // An application created from an image has no deploy key. One that already has
  // a key keeps it: it may be registered with the Git host.
  // Earlier releases stored a key nobody could read about once in 360; it has no
  // public half to register, so it is replaced.
  const stored = isGit ? (await selectDeployHook(db, id))?.deployKeyEncrypted : null;
  const needsKey = isGit && (!stored || publicKeyFromPrivate(decryptSecret(stored)) === null);

  // An edit that leaves the registry fields out keeps what is stored. Clearing
  // the username removes both halves; a new token replaces only the secret, so
  // the stored one never comes back to the browser.
  let registry: {
    registryHost: string | null;
    registryUsername: string | null;
    registryTokenEncrypted?: string | null;
  };
  if (isGit) {
    registry = { registryHost: null, registryUsername: null, registryTokenEncrypted: null };
  } else {
    const removing = input.registryUsername !== undefined && !input.registryUsername.trim();
    const username = removing ? null : (input.registryUsername?.trim() ?? current.registryUsername);
    if (removing && input.registryToken?.trim()) {
      throw new SettingsError("Enter the registry username too.");
    }
    if (!username && input.registryToken?.trim()) {
      throw new SettingsError("Enter the registry username too.");
    }
    const host =
      input.registryHost !== undefined ? input.registryHost.trim() || null : current.registryHost;
    if (username) {
      const token = input.registryToken?.trim();
      if (token) {
        registry = {
          registryHost: host,
          registryUsername: username,
          registryTokenEncrypted: encryptSecret(token),
        };
      } else {
        if (!current.registryTokenSet) throw new SettingsError("Enter the registry token.");
        registry = { registryHost: host, registryUsername: username };
      }
    } else {
      registry = { registryHost: null, registryUsername: null, registryTokenEncrypted: null };
    }
  }

  const outcome = await updateApplicationSettings(db, organizationId, id, {
    name: input.name,
    sourceType: input.sourceType,
    gitUrl: isGit ? input.gitUrl : null,
    gitBranch: input.gitBranch,
    dockerImage: isGit ? null : (input.dockerImage ?? null),
    ...registry,
    buildType: current.kind === "compose" ? "docker-compose" : input.buildType,
    port: input.port,
    healthcheckPath: input.healthcheckPath,
    volumes: input.volumes.length > 0 ? input.volumes : null,
    dataPaths: input.dataPaths?.length ? input.dataPaths : null,
    memoryMb: input.memoryMb,
    cpuMillis: Math.round(input.cpus * 1000),
    logRetentionDays: input.logRetentionDays,
    previewsEnabled: input.previewsEnabled,
    scanOnDeploy: input.scanOnDeploy,
    previewDomain: input.previewDomain || null,
    ...(needsKey ? { deployKeyEncrypted: encryptSecret(generateDeployKey().privateKey) } : {}),
  });
  if (outcome === "busy") {
    throw new ApplicationBusyError(
      "A deployment of this application is queued or running. Wait for it to finish, then save again.",
    );
  }
  return outcome === "updated";
}

/**
 * Removal is worker-owned: the row is the worker's only handle on the
 * containers, so it stays until they are stopped and the proxy is republished.
 * The panel only proves ownership and enqueues.
 */
export async function deleteApplication(
  organizationId: string,
  id: string,
  options: { deleteData?: boolean } = {},
): Promise<boolean> {
  if (!(await applicationInOrganization(getDb(), organizationId, id))) return false;
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    // No Redis means no worker, so there is no container to tear down. Keep
    // the pre-queue behaviour for that environment (e2e and a Redis-less dev
    // install) instead of leaving an undeletable row.
    return removeApplication(getDb(), organizationId, id);
  }
  try {
    await enqueueApplicationRemoval(redisUrl, id, organizationId, options);
  } catch {
    throw new QueueUnavailableError("The queue is unreachable; the application was not removed.");
  }
  return true;
}

/** The webhook settings for one application, after proving it belongs to the org. */
/** The public half of the application's deploy key, for pasting into GitHub. */
export async function getDeployKeyPublic(
  organizationId: string,
  applicationId: string,
): Promise<string | null> {
  const db = getDb();
  if (!(await applicationInOrganization(db, organizationId, applicationId))) return null;
  const hook = await selectDeployHook(db, applicationId);
  if (!hook?.deployKeyEncrypted) return null;
  return publicKeyFromPrivate(decryptSecret(hook.deployKeyEncrypted), hook.name);
}

export async function getDeployHook(
  organizationId: string,
  applicationId: string,
): Promise<DeployHook | null> {
  const db = getDb();
  if (!(await applicationInOrganization(db, organizationId, applicationId))) return null;
  return selectDeployHook(db, applicationId);
}

/**
 * The secret the webhook verifier needs. A row created before the column was
 * encrypted still holds plaintext: the first read enciphers it in place and
 * clears the old column, so the plaintext stops being readable at rest.
 */
export async function webhookSecretFor(hook: DeployHook): Promise<string | null> {
  if (hook.webhookSecretEncrypted) return decryptSecret(hook.webhookSecretEncrypted);
  if (!hook.webhookSecret) return null;
  await setWebhookSecret(getDb(), hook.id, encryptSecret(hook.webhookSecret));
  return hook.webhookSecret;
}

/** Replaces the secret. The old one stops verifying immediately. */
export async function rotateWebhookSecret(
  organizationId: string,
  applicationId: string,
): Promise<string | null> {
  const db = getDb();
  if (!(await applicationInOrganization(db, organizationId, applicationId))) return null;
  const secret = randomBytes(32).toString("hex");
  await setWebhookSecret(db, applicationId, encryptSecret(secret));
  return secret;
}
