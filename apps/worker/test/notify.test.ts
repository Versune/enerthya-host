import { beforeEach, describe, expect, it, vi } from "vitest";

const targets = vi.fn();
const claim = vi.fn();
const clear = vi.fn();
const backup = vi.fn();
const send = vi.fn();

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectDeliveryTargets: async (_db: unknown, scope: unknown, event: string) =>
    targets(scope, event),
  claimNotice: async (_db: unknown, key: string, before: Date) => claim(key, before),
  clearNotice: async (_db: unknown, key: string) => clear(key),
  selectBackupJob: async (_db: unknown, id: string) => backup(id),
}));
vi.mock("@enerthya/core/crypto", () => ({ decryptSecret: (value: string) => value }));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const {
  formatNotice,
  notifyBackupFailure,
  notifyBackupRecovery,
  notifyDomainFailure,
  notifyFailure,
  notifyPanelBackupFailure,
} = await import("../src/notify");

const channel = (type: "discord" | "webhook", host: string) => ({
  id: host,
  type,
  configEncrypted: JSON.stringify({ url: `https://${host}/hook` }),
  events: [],
});
const sent = () =>
  send.mock.calls.map(([url, init]) => ({
    url,
    body: JSON.parse((init as { body: string }).body),
  }));
const domain = {
  id: "dom-1",
  hostname: "shop.example.com",
  applicationId: "app-1",
  applicationName: "Storefront",
};

describe("notices", () => {
  beforeEach(() => {
    targets.mockReset().mockResolvedValue([channel("webhook", "hook.example")]);
    claim.mockReset().mockResolvedValue(true);
    clear.mockReset().mockResolvedValue(undefined);
    backup.mockReset().mockResolvedValue({ databaseId: "db-1", databaseName: "orders" });
    send.mockReset().mockResolvedValue({ ok: true, status: 204 });
    vi.stubGlobal("fetch", send);
    return () => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    };
  });

  it("says what failed, why and where to look", () => {
    vi.stubEnv("BETTER_AUTH_URL", "");
    expect(
      formatNotice({
        event: "deployment.failed",
        title: "Deployment failed",
        subject: "Storefront",
        error: "The build failed: no Dockerfile.",
        footnote: "deployment 12345678",
        path: "/deployments/12345678-90ab",
        data: {},
      }),
    ).toBe("Deployment failed: Storefront\nThe build failed: no Dockerfile.\ndeployment 12345678");
  });

  it("links to the page of the panel, even under an error that is cut", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://panel.example.com/");
    targets.mockResolvedValue([channel("discord", "discord.example")]);
    await notifyDomainFailure(domain, "x".repeat(5_000));
    const content = sent()[0]?.body.content as string;
    expect(content.length).toBeLessThan(2_000);
    expect(content).toMatch(/x…\n/);
    expect(content).toMatch(
      /\nOpen in the panel: https:\/\/panel\.example\.com\/applications\/app-1$/,
    );
  });

  it("keeps the payload a webhook already receives for a deployment", async () => {
    const failure = {
      applicationName: "Storefront",
      applicationId: "app-1",
      deploymentId: "dep-1",
      error: "no",
    };
    await notifyFailure(failure);
    expect(targets).toHaveBeenCalledWith({ applicationId: "app-1" }, "deployment.failed");
    expect(sent()[0]?.body).toEqual({ event: "deployment.failed", ...failure });
    // Every failed deployment is news.
    expect(claim).not.toHaveBeenCalled();
  });

  it("reports a failed backup to the channels of its database", async () => {
    await notifyBackupFailure("backup-1", "The database container is not running.");
    expect(targets).toHaveBeenCalledWith({ databaseId: "db-1" }, "backup.failed");
    expect(sent()[0]?.body).toEqual({
      event: "backup.failed",
      databaseName: "orders",
      databaseId: "db-1",
      backupId: "backup-1",
      error: "The database container is not running.",
    });
  });

  it("reports the panel's own backup to whoever set the install up", async () => {
    await notifyPanelBackupFailure("copy-1", "No container runtime answered.");
    expect(targets).toHaveBeenCalledWith("install", "backup.failed");
    expect(sent()[0]?.body).toMatchObject({ event: "backup.failed", target: "panel" });
  });

  it("is quiet while a failure it already reported lasts", async () => {
    claim.mockResolvedValue(false);
    await notifyDomainFailure(domain, "The DNS has no address.");
    expect(send).not.toHaveBeenCalled();
    const [key, before] = claim.mock.calls[0] as [string, Date];
    expect(key).toBe("domain:dom-1");
    expect(Date.now() - before.getTime()).toBeGreaterThanOrEqual(24 * 3_600_000 - 1_000);
  });

  it("does not use up the notice when nobody listens", async () => {
    targets.mockResolvedValue([]);
    await notifyDomainFailure(domain, "The DNS has no address.");
    expect(claim).not.toHaveBeenCalled();
  });

  it("forgets the notice once the backup works", async () => {
    await notifyBackupRecovery("db-1");
    expect(clear).toHaveBeenCalledWith("backup:db-1");
  });

  it("goes on to the next channel when one refuses, and never throws", async () => {
    targets.mockResolvedValue([
      channel("webhook", "down.example"),
      channel("discord", "up.example"),
    ]);
    send.mockRejectedValueOnce(new Error("connection refused"));
    await notifyDomainFailure(domain, "x".repeat(5_000));
    const last = sent()[1];
    expect(last?.url).toBe("https://up.example/hook");
    expect(last?.body.content).toMatch(/^Domain stopped working: shop\.example\.com\n/);
    // Discord refuses longer messages, and a notice must not ping anyone.
    expect(last?.body.content.length).toBeLessThan(2_000);
    expect(last?.body.allowed_mentions).toEqual({ parse: [] });

    targets.mockRejectedValue(new Error("the database is down"));
    await expect(notifyDomainFailure(domain, "y")).resolves.toBeUndefined();
  });
});
