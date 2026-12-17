import { randomUUID } from "node:crypto";
import type { GitProvider } from "@enerthya/core/git-provider";
import { isValidHostname } from "@enerthya/core/hostname";
import { parsePullRequestEvent } from "@enerthya/core/pull-request";
import {
  applicationSlugTaken,
  deleteApplicationEnvVars,
  findPreviewApplication,
  getDb,
  insertApplication,
  insertDomain,
  notifyChannel,
  removeApplication,
  selectDeployHook,
  selectEncryptedEnvVars,
  selectPreviewApplications,
  selectPreviewParent,
  updatePreviewBranch,
  upsertEnvVar,
} from "@enerthya/db";
import { deleteApplication, webhookSecretFor } from "@/lib/applications";
import { verifyWebhook } from "@/lib/webhook-auth";
import { queueWebhookDeployment } from "@/lib/webhooks";

export type PullRequestOutcome =
  | { status: "ignored"; reason: string }
  | { status: "created" | "updated" | "closed"; applicationId: string; previewNumber: number }
  | "unknown"
  | "forbidden";

export function listPreviews(organizationId: string, applicationId: string) {
  return selectPreviewApplications(getDb(), organizationId, applicationId);
}

async function uniquePreviewSlug(
  environmentId: string,
  parentSlug: string,
  number: number,
): Promise<string> {
  const db = getDb();
  const base = `${parentSlug.slice(0, 40)}-pr-${number}`.slice(0, 54);
  let candidate = base;
  for (let suffix = 2; suffix <= 20; suffix += 1) {
    if (!(await applicationSlugTaken(db, environmentId, candidate))) return candidate;
    candidate = `${base}-${suffix}`;
  }
  return `${base}-${randomUUID().slice(0, 6)}`;
}

async function syncPreviewEnvVars(
  db: ReturnType<typeof getDb>,
  parentId: string,
  previewId: string,
  replace: boolean,
): Promise<void> {
  if (replace) await deleteApplicationEnvVars(db, previewId);
  for (const variable of await selectEncryptedEnvVars(db, parentId)) {
    await upsertEnvVar(db, {
      id: randomUUID(),
      applicationId: previewId,
      key: variable.key,
      valueEncrypted: variable.valueEncrypted,
      isBuildTime: variable.isBuildTime,
    });
  }
}

async function closePreview(organizationId: string, applicationId: string): Promise<void> {
  await deleteApplication(organizationId, applicationId, { deleteData: true });
  await notifyChannel(getDb(), "proxy_publish", "{}").catch(() => undefined);
}

/**
 * Handles a pull/merge request webhook. Open, reopen, update and synchronize
 * events create or refresh the preview application for that PR; close, merge,
 * fulfilled and rejected events remove it and its data. The provider signature
 * is checked before anything is read or written.
 */
export async function handlePullRequest(
  applicationId: string,
  rawBody: string,
  auth: { provider: GitProvider; event: string | null; header: string | null },
): Promise<PullRequestOutcome> {
  const db = getDb();
  const hook = await selectDeployHook(db, applicationId);
  if (!hook) return "unknown";
  const secret = await webhookSecretFor(hook);
  if (!secret) return "forbidden";
  if (!verifyWebhook(auth.provider, secret, rawBody, auth.header)) return "forbidden";

  const parent = await selectPreviewParent(db, applicationId);
  if (!parent) return "unknown";
  const parsed = parsePullRequestEvent(auth.provider, auth.event, rawBody);
  if (!parsed) return { status: "ignored", reason: "The event is not a pull request." };
  if ("ignored" in parsed) return { status: "ignored", reason: parsed.ignored };

  const preview = await findPreviewApplication(db, parent.id, parsed.number);

  if (parsed.action === "close") {
    if (!preview) {
      return {
        status: "ignored",
        reason: `No preview is open for pull request #${parsed.number}.`,
      };
    }
    await closePreview(parent.organizationId, preview.id);
    return { status: "closed", applicationId: preview.id, previewNumber: parsed.number };
  }

  if (!parent.previewsEnabled || !parent.previewDomain) {
    return {
      status: "ignored",
      reason: "Preview deployments are disabled for this application.",
    };
  }
  if (parsed.baseRef !== parent.gitBranch) {
    return {
      status: "ignored",
      reason: `Pull request #${parsed.number} targets ${parsed.baseRef}, not ${parent.gitBranch}.`,
    };
  }

  let previewId: string;
  let outcome: "created" | "updated";
  if (preview) {
    previewId = preview.id;
    outcome = "updated";
    if (preview.gitBranch !== parsed.headRef) {
      await updatePreviewBranch(db, previewId, parsed.headRef);
    }
    // The preview follows the parent's environment variables on every update.
    await syncPreviewEnvVars(db, parent.id, previewId, true);
  } else {
    previewId = randomUUID();
    outcome = "created";
    const slug = await uniquePreviewSlug(parent.environmentId, parent.slug, parsed.number);
    const hostname = `${slug}.${parent.previewDomain}`.toLowerCase();
    const routable = parent.kind === "web" || parent.kind === "compose";
    if (routable && (hostname.length > 253 || !isValidHostname(hostname))) {
      return {
        status: "ignored",
        reason: `The preview hostname ${hostname} is not a valid DNS name. Use a shorter slug or preview domain.`,
      };
    }

    await insertApplication(db, {
      id: previewId,
      environmentId: parent.environmentId,
      serverId: parent.serverId,
      name: `${parent.name} (PR #${parsed.number})`.slice(0, 100),
      slug,
      sourceType: parent.sourceType,
      kind: parent.kind,
      gitUrl: parent.gitUrl,
      gitBranch: parsed.headRef,
      gitProvider: parent.gitProvider,
      dockerImage: parent.dockerImage,
      buildType: parent.buildType,
      dockerfilePath: parent.dockerfilePath,
      composePath: parent.composePath,
      baseDirectory: parent.baseDirectory,
      port: parent.port,
      healthcheckPath: parent.healthcheckPath,
      healthcheckIntervalSeconds: parent.healthcheckIntervalSeconds,
      replicas: parent.replicas,
      autoDeploy: false,
      logRetentionDays: parent.logRetentionDays,
      previewsEnabled: false,
      previewDomain: null,
      previewParentId: parent.id,
      previewNumber: parsed.number,
      volumes: parent.volumes,
      dataPaths: parent.dataPaths,
      memoryMb: parent.memoryMb,
      cpuMillis: parent.cpuMillis,
      webhookSecret: null,
      webhookSecretEncrypted: null,
      deployKeyEncrypted: parent.deployKeyEncrypted,
    });

    try {
      await syncPreviewEnvVars(db, parent.id, previewId, false);
      if (routable) {
        const stored = await insertDomain(db, parent.organizationId, {
          id: randomUUID(),
          applicationId: previewId,
          hostname,
        });
        if (!stored) throw new Error("The preview domain could not be stored.");
        await notifyChannel(db, "proxy_publish", "{}").catch(() => undefined);
      }
    } catch (error) {
      await removeApplication(db, parent.organizationId, previewId).catch(() => undefined);
      throw error;
    }
  }

  await queueWebhookDeployment(db, previewId);
  return { status: outcome, applicationId: previewId, previewNumber: parsed.number };
}
