export const GIT_PROVIDERS = ["github", "gitlab", "gitea", "bitbucket"] as const;

export type GitProvider = (typeof GIT_PROVIDERS)[number];

/**
 * The provider a repository URL points at, or null when it has no host. A
 * self-hosted server named after its software is recognised; anything else
 * falls back to GitHub, the default this panel started with.
 */
export function gitProviderFromUrl(url: string | null | undefined): GitProvider | null {
  if (!url) return null;
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    const match = /^[^@]+@([^:]+):/.exec(url);
    host = match?.[1] ?? "";
  }
  host = host.toLowerCase();
  if (!host) return null;
  if (host === "bitbucket.org" || host.includes("bitbucket")) return "bitbucket";
  if (host.includes("gitlab")) return "gitlab";
  if (host.includes("gitea") || host.includes("codeberg") || host.includes("forgejo")) {
    return "gitea";
  }
  return "github";
}

export function gitProviderLabel(provider: GitProvider): string {
  switch (provider) {
    case "github":
      return "GitHub";
    case "gitlab":
      return "GitLab";
    case "gitea":
      return "Gitea";
    case "bitbucket":
      return "Bitbucket";
  }
}
