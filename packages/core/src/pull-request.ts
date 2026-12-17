import type { GitProvider } from "./git-provider";

export type PullRequestEvent = {
  action: "deploy" | "close";
  number: number;
  headRef: string;
  headSha: string | null;
  baseRef: string;
};

export type ParsedPullRequest = PullRequestEvent | { ignored: string } | null;

/**
 * Whether the provider's event header names a pull/merge request. Anything
 * else (push, ping, issues, comments) belongs to the auto-deploy path.
 */
export function isPullRequestEvent(provider: GitProvider, event: string | null): boolean {
  if (!event) return false;
  const name = event.toLowerCase();
  switch (provider) {
    case "github":
    case "gitea":
      return name === "pull_request";
    case "gitlab":
      return name === "merge request hook" || name === "merge_request_hook";
    case "bitbucket":
      return name.startsWith("pullrequest:");
  }
}

type PullRequestPayload = {
  action?: string;
  number?: number;
  pull_request?: {
    number?: number;
    head?: { ref?: string; sha?: string };
    base?: { ref?: string };
  };
};

type GitLabPayload = {
  object_kind?: string;
  object_attributes?: {
    action?: string;
    iid?: number;
    source_branch?: string;
    target_branch?: string;
    last_commit?: { id?: string };
  };
};

type BitbucketPayload = {
  pullrequest?: {
    id?: number;
    source?: { branch?: { name?: string }; commit?: { hash?: string } };
    destination?: { branch?: { name?: string } };
  };
};

function parseJson(rawBody: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(rawBody) as unknown;
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Reads the branch a pull request event wants deployed, or says why it changes
 * nothing the panel acts on. Returns null when the event is not a pull request.
 */
export function parsePullRequestEvent(
  provider: GitProvider,
  event: string | null,
  rawBody: string,
): ParsedPullRequest {
  if (!isPullRequestEvent(provider, event)) return null;
  const payload = parseJson(rawBody);
  if (!payload) return { ignored: "The payload was not a JSON object." };

  if (provider === "gitlab") {
    const body = payload as GitLabPayload;
    if (body.object_kind !== "merge_request") {
      return { ignored: "The GitLab payload was not a merge request." };
    }
    const attributes = body.object_attributes;
    const action = attributes?.action ?? "";
    const number = attributes?.iid;
    const headRef = attributes?.source_branch;
    const baseRef = attributes?.target_branch;
    if (!attributes || !Number.isInteger(number) || !headRef || !baseRef) {
      return { ignored: "The merge request payload did not name its source, target and number." };
    }
    if (action === "open" || action === "reopen" || action === "update") {
      return {
        action: "deploy",
        number: number as number,
        headRef,
        headSha: attributes.last_commit?.id ?? null,
        baseRef,
      };
    }
    if (action === "close" || action === "merge") {
      return { action: "close", number: number as number, headRef, headSha: null, baseRef };
    }
    return { ignored: `GitLab merge request action ${action || "unknown"} changes nothing.` };
  }

  if (provider === "bitbucket") {
    const body = payload as BitbucketPayload;
    const request = body.pullrequest;
    const number = request?.id;
    const headRef = request?.source?.branch?.name;
    const baseRef = request?.destination?.branch?.name;
    const key = (event ?? "").toLowerCase();
    if (!request || !Number.isInteger(number) || !headRef || !baseRef) {
      return { ignored: "The pull request payload did not name its source, target and number." };
    }
    if (key === "pullrequest:created" || key === "pullrequest:updated") {
      return {
        action: "deploy",
        number: number as number,
        headRef,
        headSha: request.source?.commit?.hash ?? null,
        baseRef,
      };
    }
    if (key === "pullrequest:fulfilled" || key === "pullrequest:rejected") {
      return { action: "close", number: number as number, headRef, headSha: null, baseRef };
    }
    return { ignored: `Bitbucket event ${key} changes nothing.` };
  }

  const body = payload as PullRequestPayload;
  const request = body.pull_request;
  const action = body.action ?? "";
  const number = body.number ?? request?.number;
  const headRef = request?.head?.ref;
  const baseRef = request?.base?.ref;
  if (!request || !Number.isInteger(number) || !headRef || !baseRef) {
    return { ignored: "The pull request payload did not name its source, target and number." };
  }
  if (action === "opened" || action === "reopened" || action === "synchronize") {
    return {
      action: "deploy",
      number: number as number,
      headRef,
      headSha: request.head?.sha ?? null,
      baseRef,
    };
  }
  if (action === "closed") {
    return { action: "close", number: number as number, headRef, headSha: null, baseRef };
  }
  return { ignored: `Pull request action ${action || "unknown"} changes nothing.` };
}
