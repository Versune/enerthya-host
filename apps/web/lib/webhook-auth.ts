import type { GitProvider } from "@enerthya/core/git-provider";
import {
  verifyGiteaSignature,
  verifyGithubSignature,
  verifyGitlabToken,
} from "@enerthya/core/webhook";

/** The signature/token header each provider sends. */
export function authHeader(provider: GitProvider, request: Request): string | null {
  switch (provider) {
    case "github":
      return request.headers.get("x-hub-signature-256");
    case "gitlab":
      return request.headers.get("x-gitlab-token");
    case "gitea":
      return request.headers.get("x-gitea-signature");
    case "bitbucket":
      return request.headers.get("x-hub-signature");
  }
}

/** The event name header each provider sends: push, pull_request, etc. */
export function eventHeader(provider: GitProvider, request: Request): string | null {
  switch (provider) {
    case "github":
      return request.headers.get("x-github-event");
    case "gitlab":
      return request.headers.get("x-gitlab-event");
    case "gitea":
      return request.headers.get("x-gitea-event");
    case "bitbucket":
      return request.headers.get("x-event-key");
  }
}

export function verifyWebhook(
  provider: GitProvider,
  secret: string,
  rawBody: string,
  header: string | null,
): boolean {
  switch (provider) {
    case "github":
      return verifyGithubSignature(secret, rawBody, header);
    case "gitlab":
      return verifyGitlabToken(secret, header);
    case "gitea":
      return verifyGiteaSignature(secret, rawBody, header);
    case "bitbucket":
      // Bitbucket Cloud signs the raw body with HMAC-SHA256 as `sha256=<hex>`.
      return verifyGithubSignature(secret, rawBody, header);
  }
}
