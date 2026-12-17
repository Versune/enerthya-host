import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const selectHook = vi.fn();
const selectParent = vi.fn();
const findPreview = vi.fn();
const insertApp = vi.fn();
const slugTaken = vi.fn();
const encryptedEnv = vi.fn();
const upsertEnv = vi.fn();
const insertDomain = vi.fn();
const notify = vi.fn();
const removeApp = vi.fn();
const updateBranch = vi.fn();
const queueDeployment = vi.fn();
const secretFor = vi.fn();
const removePreview = vi.fn();
const deleteEnvVars = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectDeployHook: (...args: unknown[]) => selectHook(...args),
  selectPreviewParent: (...args: unknown[]) => selectParent(...args),
  findPreviewApplication: (...args: unknown[]) => findPreview(...args),
  insertApplication: (...args: unknown[]) => insertApp(...args),
  applicationSlugTaken: (...args: unknown[]) => slugTaken(...args),
  selectEncryptedEnvVars: (...args: unknown[]) => encryptedEnv(...args),
  upsertEnvVar: (...args: unknown[]) => upsertEnv(...args),
  insertDomain: (...args: unknown[]) => insertDomain(...args),
  notifyChannel: (...args: unknown[]) => notify(...args),
  removeApplication: (...args: unknown[]) => removeApp(...args),
  updatePreviewBranch: (...args: unknown[]) => updateBranch(...args),
  deleteApplicationEnvVars: (...args: unknown[]) => deleteEnvVars(...args),
  selectPreviewApplications: vi.fn(),
}));
vi.mock("@/lib/applications", () => ({
  webhookSecretFor: (...args: unknown[]) => secretFor(...args),
  deleteApplication: (...args: unknown[]) => removePreview(...args),
}));
vi.mock("@/lib/webhooks", () => ({
  queueWebhookDeployment: (...args: unknown[]) => queueDeployment(...args),
}));

const { handlePullRequest } = await import("@/lib/previews");

const SECRET = "webhook-secret";
const parent = {
  id: "app_1",
  organizationId: "org_1",
  environmentId: "env_1",
  serverId: null,
  name: "Shop",
  slug: "shop",
  sourceType: "git" as const,
  kind: "web" as const,
  gitUrl: "https://github.com/acme/shop",
  gitBranch: "main",
  gitProvider: null,
  dockerImage: null,
  buildType: "dockerfile" as const,
  dockerfilePath: null,
  composePath: null,
  baseDirectory: null,
  port: 3000,
  healthcheckPath: "/",
  healthcheckIntervalSeconds: 10,
  replicas: 1,
  volumes: null,
  dataPaths: null,
  memoryMb: 512,
  cpuMillis: 1000,
  logRetentionDays: 7,
  previewsEnabled: true,
  previewDomain: "previews.example.com",
  deployKeyEncrypted: "enc-key",
};

const prBody = (action = "opened") =>
  JSON.stringify({
    action,
    number: 8,
    pull_request: { head: { ref: "feature/cart", sha: "abc" }, base: { ref: "main" } },
  });
const signed = (body: string) => ({
  provider: "github" as const,
  event: "pull_request",
  header: `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`,
});

describe("handlePullRequest", () => {
  beforeEach(() => {
    selectHook.mockReset().mockResolvedValue({ id: "app_1", webhookSecretEncrypted: "enc" });
    secretFor.mockReset().mockResolvedValue(SECRET);
    selectParent.mockReset().mockResolvedValue(parent);
    findPreview.mockReset().mockResolvedValue(null);
    insertApp.mockReset().mockResolvedValue("preview-id");
    slugTaken.mockReset().mockResolvedValue(false);
    encryptedEnv
      .mockReset()
      .mockResolvedValue([{ key: "API_URL", valueEncrypted: "cipher", isBuildTime: false }]);
    upsertEnv.mockReset().mockResolvedValue(undefined);
    insertDomain.mockReset().mockResolvedValue(true);
    notify.mockReset().mockResolvedValue(undefined);
    removeApp.mockReset().mockResolvedValue(undefined);
    updateBranch.mockReset().mockResolvedValue(undefined);
    queueDeployment.mockReset().mockResolvedValue("dep-1");
    removePreview.mockReset().mockResolvedValue(true);
    deleteEnvVars.mockReset().mockResolvedValue(undefined);
  });

  it("creates a preview application, copies env vars, adds the domain and queues a deployment", async () => {
    const body = prBody();
    const outcome = await handlePullRequest("app_1", body, signed(body));
    expect(outcome).toMatchObject({ status: "created", previewNumber: 8 });

    const row = insertApp.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(row).toMatchObject({
      previewParentId: "app_1",
      previewNumber: 8,
      slug: "shop-pr-8",
      gitBranch: "feature/cart",
      autoDeploy: false,
      previewsEnabled: false,
      deployKeyEncrypted: "enc-key",
      sourceType: "git",
    });
    expect(upsertEnv).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        applicationId: row.id,
        key: "API_URL",
        valueEncrypted: "cipher",
      }),
    );
    expect(insertDomain).toHaveBeenCalledWith(
      {},
      "org_1",
      expect.objectContaining({
        applicationId: row.id,
        hostname: "shop-pr-8.previews.example.com",
      }),
    );
    expect(queueDeployment).toHaveBeenCalledWith({}, row.id);
  });

  it("refuses an invalid signature before reading or writing anything", async () => {
    const body = prBody();
    const outcome = await handlePullRequest("app_1", body, {
      provider: "github",
      event: "pull_request",
      header: "sha256=deadbeef",
    });
    expect(outcome).toBe("forbidden");
    expect(selectParent).not.toHaveBeenCalled();
    expect(insertApp).not.toHaveBeenCalled();
  });

  it("ignores pull requests when previews are disabled", async () => {
    selectParent.mockResolvedValue({ ...parent, previewsEnabled: false });
    const body = prBody();
    const outcome = await handlePullRequest("app_1", body, signed(body));
    expect(outcome).toMatchObject({
      status: "ignored",
      reason: expect.stringContaining("disabled"),
    });
    expect(insertApp).not.toHaveBeenCalled();
  });

  it("ignores a pull request targeting another branch", async () => {
    const body = JSON.stringify({
      action: "opened",
      number: 9,
      pull_request: { head: { ref: "feat", sha: "x" }, base: { ref: "develop" } },
    });
    const outcome = await handlePullRequest("app_1", body, signed(body));
    expect(outcome).toMatchObject({
      status: "ignored",
      reason: expect.stringContaining("develop"),
    });
    expect(queueDeployment).not.toHaveBeenCalled();
  });

  it("updates the branch of an existing preview and queues it again", async () => {
    findPreview.mockResolvedValue({
      id: "preview-old",
      slug: "shop-pr-8",
      environmentId: "env_1",
      gitBranch: "feature/old",
    });
    const body = prBody("synchronize");
    const outcome = await handlePullRequest("app_1", body, signed(body));
    expect(outcome).toMatchObject({ status: "updated" });
    expect(updateBranch).toHaveBeenCalledWith({}, "preview-old", "feature/cart");
    expect(deleteEnvVars).toHaveBeenCalledWith({}, "preview-old");
    expect(upsertEnv).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ applicationId: "preview-old", key: "API_URL" }),
    );
    expect(insertApp).not.toHaveBeenCalled();
    expect(queueDeployment).toHaveBeenCalledWith({}, "preview-old");
  });

  it("removes the preview with its data when the pull request closes", async () => {
    findPreview.mockResolvedValue({
      id: "preview-8",
      slug: "shop-pr-8",
      environmentId: "env_1",
      gitBranch: "feature/cart",
    });
    const body = prBody("closed");
    const outcome = await handlePullRequest("app_1", body, signed(body));
    expect(outcome).toMatchObject({ status: "closed", applicationId: "preview-8" });
    expect(removePreview).toHaveBeenCalledWith("org_1", "preview-8", { deleteData: true });
    expect(queueDeployment).not.toHaveBeenCalled();
  });

  it("ignores a close when no preview was open", async () => {
    const body = prBody("closed");
    const outcome = await handlePullRequest("app_1", body, signed(body));
    expect(outcome).toMatchObject({ status: "ignored" });
    expect(removePreview).not.toHaveBeenCalled();
  });
});
