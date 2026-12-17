import type { GitProvider } from "@enerthya/core/git-provider";
import { isPullRequestEvent } from "@enerthya/core/pull-request";
import { handlePullRequest } from "./previews";
import { authHeader, eventHeader } from "./webhook-auth";
import { handlePush } from "./webhooks";

/** GitHub and Bitbucket push payloads are far smaller than this; anything larger is not ours. */
const MAX_BODY_BYTES = 1024 * 1024;

/**
 * Reads the raw body with a hard cap. Content-Length is only a hint — it can be
 * missing or wrong — so the stream itself is bounded and the reader is cancelled
 * as soon as the cap is crossed. Returns null when the body is too large.
 */
async function readBodyCapped(request: Request, limit: number): Promise<string | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > limit) return null;
  if (!request.body) return "";

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return body + decoder.decode();
}

/**
 * The shared webhook endpoint: there is no session here. The provider's
 * signature over the raw body, computed with the application's own secret, is
 * the credential. Pull/merge request events manage preview deployments; push
 * events run the auto-deploy path.
 */
export async function handleWebhookRequest(
  request: Request,
  applicationId: string,
  provider: GitProvider,
): Promise<Response> {
  const rawBody = await readBodyCapped(request, MAX_BODY_BYTES);
  if (rawBody === null) {
    return Response.json({ error: "Payload too large" }, { status: 413 });
  }
  const header = authHeader(provider, request);
  const event = eventHeader(provider, request);
  try {
    if (isPullRequestEvent(provider, event)) {
      const outcome = await handlePullRequest(applicationId, rawBody, {
        provider,
        event,
        header,
      });
      if (outcome === "unknown") {
        return Response.json({ error: "Unknown application" }, { status: 404 });
      }
      if (outcome === "forbidden") {
        return Response.json({ error: "Invalid signature" }, { status: 401 });
      }
      if (outcome.status === "ignored") {
        return Response.json({ ignored: outcome.reason }, { status: 202 });
      }
      return Response.json(
        {
          preview: outcome.status,
          applicationId: outcome.applicationId,
          pullRequest: outcome.previewNumber,
        },
        { status: 202 },
      );
    }

    const outcome = await handlePush(applicationId, rawBody, { provider, header });
    if (outcome === "unknown")
      return Response.json({ error: "Unknown application" }, { status: 404 });
    if (outcome === "forbidden") {
      return Response.json({ error: "Invalid signature" }, { status: 401 });
    }
    if (outcome.status === "ignored") {
      return Response.json({ ignored: outcome.reason }, { status: 202 });
    }
    return Response.json({ queued: outcome.deploymentId }, { status: 202 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "The queue is unreachable." },
      { status: 503 },
    );
  }
}
