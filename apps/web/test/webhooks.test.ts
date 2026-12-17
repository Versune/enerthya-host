import { beforeEach, describe, expect, it, vi } from "vitest";

const hook = vi.fn();
const secret = vi.fn();
const insert = vi.fn();
const transition = vi.fn();
const enqueue = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectDeployHook: (...args: unknown[]) => hook(...args),
  insertDeployment: (...args: unknown[]) => insert(...args),
  transitionDeployment: (...args: unknown[]) => transition(...args),
}));
vi.mock("@enerthya/core/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/queue")>()),
  enqueueDeployment: (...args: unknown[]) => enqueue(...args),
}));
vi.mock("@/lib/applications", () => ({
  webhookSecretFor: (...args: unknown[]) => secret(...args),
}));

const { handlePush } = await import("@/lib/webhooks");
const { verifyGiteaSignature, verifyGithubSignature } = await import("@enerthya/core/webhook");
const { createHmac } = await import("node:crypto");

const SECRET = "webhook-secret";
const body = JSON.stringify({ ref: "refs/heads/main", after: "abc123" });
const baseHook = { id: "app_1", gitBranch: "main", autoDeploy: true };

describe("handlePush across git providers", () => {
  beforeEach(() => {
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
    hook.mockReset().mockResolvedValue(baseHook);
    secret.mockReset().mockResolvedValue(SECRET);
    insert.mockReset().mockResolvedValue(undefined);
    transition.mockReset().mockResolvedValue(true);
    enqueue.mockReset().mockResolvedValue(undefined);
  });

  it("accepts a GitLab push with the matching X-Gitlab-Token header", async () => {
    const outcome = await handlePush("app_1", body, { provider: "gitlab", header: SECRET });
    expect(outcome).toMatchObject({ status: "queued" });
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it("refuses a GitLab token for another secret", async () => {
    const outcome = await handlePush("app_1", body, { provider: "gitlab", header: "wrong" });
    expect(outcome).toBe("forbidden");
    expect(insert).not.toHaveBeenCalled();
  });

  it("accepts a Gitea signature and refuses a tampered body", async () => {
    const signature = createHmac("sha256", SECRET).update(body).digest("hex");
    expect(verifyGiteaSignature(SECRET, body, signature)).toBe(true);
    await expect(
      handlePush("app_1", body, { provider: "gitea", header: signature }),
    ).resolves.toMatchObject({ status: "queued" });

    const tampered = await handlePush("app_1", `${body} `, {
      provider: "gitea",
      header: signature,
    });
    expect(tampered).toBe("forbidden");
  });

  it("reads Bitbucket's push.changes payload and the sha256 signature", async () => {
    const bitbucket = JSON.stringify({
      push: {
        changes: [
          { new: { type: "tag", name: "v1" } },
          { new: { type: "branch", name: "main", target: { hash: "abc123" } } },
        ],
      },
    });
    const header = `sha256=${createHmac("sha256", SECRET).update(bitbucket).digest("hex")}`;
    expect(verifyGithubSignature(SECRET, bitbucket, header)).toBe(true);
    const outcome = await handlePush("app_1", bitbucket, { provider: "bitbucket", header });
    expect(outcome).toMatchObject({ status: "queued" });
  });

  it("ignores a push to another branch and a GitLab non-push event", async () => {
    const other = await handlePush("app_1", JSON.stringify({ ref: "refs/heads/dev" }), {
      provider: "gitlab",
      header: SECRET,
    });
    expect(other).toMatchObject({ status: "ignored" });

    const tag = await handlePush(
      "app_1",
      JSON.stringify({ object_kind: "tag_push", ref: "refs/tags/v1" }),
      { provider: "gitlab", header: SECRET },
    );
    expect(tag).toMatchObject({ status: "ignored" });
    expect(insert).not.toHaveBeenCalled();
  });

  it("still honours auto-deploy disabled after verifying the signature", async () => {
    hook.mockResolvedValue({ ...baseHook, autoDeploy: false });
    const outcome = await handlePush("app_1", body, { provider: "github", header: "bad" });
    expect(outcome).toBe("forbidden");
    const header = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
    const ignored = await handlePush("app_1", body, { provider: "github", header });
    expect(ignored).toMatchObject({ status: "ignored" });
  });
});
