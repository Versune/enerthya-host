import { randomUUID } from "node:crypto";
import type { GitProvider } from "@enerthya/core/git-provider";
import { enqueueDeployment } from "@enerthya/core/queue";
import { getDb, insertDeployment, selectDeployHook, transitionDeployment } from "@enerthya/db";
import { webhookSecretFor } from "@/lib/applications";
import { verifyWebhook } from "@/lib/webhook-auth";

export type PushOutcome =
  | { status: "queued"; deploymentId: string }
  | { status: "ignored"; reason: string };

type ParsedPush = { ref: string | null; after: string | null } | { ignored: string };

/** Reads the branch a provider's push payload names. */
function parsePush(provider: GitProvider, rawBody: string): ParsedPush {
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { ignored: "The payload was not JSON." };
  }
  if (provider === "bitbucket") {
    const body = payload as {
      push?: {
        changes?: { new?: { type?: string; name?: string; target?: { hash?: string } } }[];
      };
    };
    const change = body.push?.changes?.find((item) => item.new?.type === "branch" && item.new.name);
    if (!change?.new?.name) return { ignored: "The push did not name a branch." };
    return { ref: `refs/heads/${change.new.name}`, after: change.new.target?.hash ?? null };
  }
  const body = payload as { ref?: unknown; after?: unknown; object_kind?: string; zen?: string };
  if (provider === "gitlab" && body.object_kind && body.object_kind !== "push") {
    return { ignored: `GitLab sent a ${body.object_kind} event, not a push.` };
  }
  if (provider === "github" && body.zen) {
    return { ignored: "This is GitHub's ping event." };
  }
  return {
    ref: typeof body.ref === "string" ? body.ref : null,
    after: typeof body.after === "string" ? body.after : null,
  };
}

/**
 * Queues a deployment for an application, recording why a missing queue
 * stopped it so the row does not stay queued forever.
 */
export async function queueWebhookDeployment(
  db: ReturnType<typeof getDb>,
  applicationId: string,
): Promise<string> {
  const id = randomUUID();
  await insertDeployment(db, { id, applicationId });
  const redisUrl = process.env.REDIS_URL;
  try {
    if (!redisUrl) throw new Error("REDIS_URL is not set in the panel's environment.");
    await enqueueDeployment(redisUrl, id);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "The queue is unreachable.";
    await transitionDeployment(db, id, ["queued"], "failed", {
      error: `The deployment could not be queued: ${reason}`,
      finishedAt: new Date(),
    });
    throw new Error(reason);
  }
  return id;
}

/**
 * A push on the branch the application deploys queues a deployment. The
 * provider's signature is verified against the application's own secret, so a
 * caller cannot deploy someone else's application, and `autoDeploy` is honoured.
 */
export async function handlePush(
  applicationId: string,
  rawBody: string,
  auth: { provider: GitProvider; header: string | null },
): Promise<PushOutcome | "unknown" | "forbidden"> {
  const db = getDb();
  const hook = await selectDeployHook(db, applicationId);
  if (!hook) return "unknown";
  const secret = await webhookSecretFor(hook);
  if (!secret) return "forbidden";
  if (!verifyWebhook(auth.provider, secret, rawBody, auth.header)) return "forbidden";
  if (!hook.autoDeploy) {
    return { status: "ignored", reason: "Auto-deploy is disabled for this application." };
  }

  const push = parsePush(auth.provider, rawBody);
  if ("ignored" in push) return { status: "ignored", reason: push.ignored };

  const expectedRef = `refs/heads/${hook.gitBranch}`;
  if (push.ref !== expectedRef) {
    return {
      status: "ignored",
      reason: `The push was to ${push.ref ?? "an unknown ref"}; this application deploys ${expectedRef}.`,
    };
  }

  const deploymentId = await queueWebhookDeployment(db, applicationId);
  return { status: "queued", deploymentId };
}
