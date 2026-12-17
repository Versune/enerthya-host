import { describe, expect, it } from "vitest";
import { isPullRequestEvent, parsePullRequestEvent } from "../src/pull-request";

describe("pull request events", () => {
  it("recognises the event headers per provider", () => {
    expect(isPullRequestEvent("github", "pull_request")).toBe(true);
    expect(isPullRequestEvent("github", "push")).toBe(false);
    expect(isPullRequestEvent("gitlab", "Merge Request Hook")).toBe(true);
    expect(isPullRequestEvent("gitlab", "Push Hook")).toBe(false);
    expect(isPullRequestEvent("gitea", "pull_request")).toBe(true);
    expect(isPullRequestEvent("bitbucket", "pullrequest:created")).toBe(true);
    expect(isPullRequestEvent("bitbucket", "repo:push")).toBe(false);
    expect(isPullRequestEvent("github", null)).toBe(false);
  });

  it("parses GitHub opened, synchronize and closed events", () => {
    const body = (action: string) =>
      JSON.stringify({
        action,
        number: 7,
        pull_request: { head: { ref: "feature/cart", sha: "abc123" }, base: { ref: "main" } },
      });
    expect(parsePullRequestEvent("github", "pull_request", body("opened"))).toEqual({
      action: "deploy",
      number: 7,
      headRef: "feature/cart",
      headSha: "abc123",
      baseRef: "main",
    });
    expect(parsePullRequestEvent("github", "pull_request", body("synchronize"))).toMatchObject({
      action: "deploy",
    });
    expect(parsePullRequestEvent("github", "pull_request", body("closed"))).toEqual({
      action: "close",
      number: 7,
      headRef: "feature/cart",
      headSha: null,
      baseRef: "main",
    });
    expect(parsePullRequestEvent("github", "pull_request", body("labeled"))).toMatchObject({
      ignored: expect.stringContaining("labeled"),
    });
    expect(parsePullRequestEvent("github", "push", body("opened"))).toBeNull();
  });

  it("parses Gitea pull request events", () => {
    const payload = JSON.stringify({
      action: "opened",
      number: 3,
      pull_request: { head: { ref: "pr-branch", sha: "def" }, base: { ref: "main" } },
    });
    expect(parsePullRequestEvent("gitea", "pull_request", payload)).toMatchObject({
      action: "deploy",
      number: 3,
      headRef: "pr-branch",
      baseRef: "main",
    });
  });

  it("parses GitLab merge request open, update, close and merge", () => {
    const payload = (action: string) =>
      JSON.stringify({
        object_kind: "merge_request",
        object_attributes: {
          action,
          iid: 12,
          source_branch: "feature/x",
          target_branch: "main",
          last_commit: { id: "sha1" },
        },
      });
    expect(parsePullRequestEvent("gitlab", "Merge Request Hook", payload("open"))).toEqual({
      action: "deploy",
      number: 12,
      headRef: "feature/x",
      headSha: "sha1",
      baseRef: "main",
    });
    expect(parsePullRequestEvent("gitlab", "Merge Request Hook", payload("update"))).toMatchObject({
      action: "deploy",
    });
    expect(parsePullRequestEvent("gitlab", "Merge Request Hook", payload("merge"))).toEqual({
      action: "close",
      number: 12,
      headRef: "feature/x",
      headSha: null,
      baseRef: "main",
    });
    expect(
      parsePullRequestEvent("gitlab", "Merge Request Hook", payload("approved")),
    ).toMatchObject({ ignored: expect.stringContaining("approved") });
    expect(parsePullRequestEvent("gitlab", "Push Hook", payload("open"))).toBeNull();
  });

  it("parses Bitbucket created/updated/fulfilled/rejected payloads", () => {
    const payload = JSON.stringify({
      pullrequest: {
        id: 5,
        source: { branch: { name: "dev" }, commit: { hash: "cafe" } },
        destination: { branch: { name: "main" } },
      },
    });
    expect(parsePullRequestEvent("bitbucket", "pullrequest:created", payload)).toEqual({
      action: "deploy",
      number: 5,
      headRef: "dev",
      headSha: "cafe",
      baseRef: "main",
    });
    expect(parsePullRequestEvent("bitbucket", "pullrequest:rejected", payload)).toEqual({
      action: "close",
      number: 5,
      headRef: "dev",
      headSha: null,
      baseRef: "main",
    });
    expect(
      parsePullRequestEvent("bitbucket", "pullrequest:comment_created", payload),
    ).toMatchObject({ ignored: expect.stringContaining("comment_created") });
    expect(parsePullRequestEvent("bitbucket", "repo:push", payload)).toBeNull();
  });

  it("refuses malformed payloads without throwing", () => {
    expect(parsePullRequestEvent("github", "pull_request", "not json")).toMatchObject({
      ignored: expect.stringContaining("JSON"),
    });
    expect(parsePullRequestEvent("github", "pull_request", "{}")).toMatchObject({
      ignored: expect.stringContaining("did not name"),
    });
  });
});
