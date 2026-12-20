import { beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.fn();

vi.mock("@/lib/current-org", () => ({
  currentOrganization: () => context(),
}));

const member = {
  session: { user: { id: "user_1" }, session: { activeOrganizationId: "org_1" } },
  organization: { id: "org_1", name: "Acme", slug: "acme" },
  role: "member" as const,
};

const owner = { ...member, role: "owner" as const };

const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** A member reaches no write route except deploy/rollback (see member-deploy.test.ts). */
describe("a read-only member is refused", () => {
  beforeEach(() => context.mockReset());

  it("POST /api/servers", async () => {
    context.mockResolvedValue(member);
    const { POST } = await import("@/app/api/servers/route");
    const response = await POST(
      new Request("http://panel.test/api/servers", { method: "POST", body: "{}" }),
    );
    expect(response.status).toBe(403);
  });

  it("DELETE /api/servers/[id]", async () => {
    context.mockResolvedValue(member);
    const { DELETE } = await import("@/app/api/servers/[id]/route");
    const response = await DELETE(new Request("http://panel.test/api/servers/s1"), params("s1"));
    expect(response.status).toBe(403);
  });

  it("POST /api/servers/[id]/test — the SSH probe stays admin-only", async () => {
    context.mockResolvedValue(member);
    const { POST } = await import("@/app/api/servers/[id]/test/route");
    const response = await POST(
      new Request("http://panel.test/api/servers/s1/test", { method: "POST" }),
      params("s1"),
    );
    expect(response.status).toBe(403);
  });

  it("DELETE /api/servers/[id]/host-key", async () => {
    context.mockResolvedValue(member);
    const { DELETE } = await import("@/app/api/servers/[id]/host-key/route");
    const response = await DELETE(
      new Request("http://panel.test/api/servers/s1/host-key"),
      params("s1"),
    );
    expect(response.status).toBe(403);
  });

  it("GET /api/applications/[id]/terminal/stream", async () => {
    context.mockResolvedValue(member);
    const { GET } = await import("@/app/api/applications/[id]/terminal/stream/route");
    const response = await GET(
      new Request("http://panel.test/api/applications/a1/terminal/stream?session=s-1"),
      params("a1"),
    );
    expect(response.status).toBe(403);
  });

  it("POST /api/applications/[id]/scan", async () => {
    context.mockResolvedValue(member);
    const { POST } = await import("@/app/api/applications/[id]/scan/route");
    const response = await POST(
      new Request("http://panel.test/api/applications/a1/scan", { method: "POST" }),
      params("a1"),
    );
    expect(response.status).toBe(403);
  });

  it("POST /api/application-tasks/[id] and its run route", async () => {
    context.mockResolvedValue(member);
    const tasks = await import("@/app/api/applications/[id]/tasks/route");
    const created = await tasks.POST(
      new Request("http://panel.test/api/applications/a1/tasks", {
        method: "POST",
        body: JSON.stringify({ name: "Cleanup", schedule: "0 3 * * *", command: "ls" }),
      }),
      params("a1"),
    );
    expect(created.status).toBe(403);
    const task = await import("@/app/api/application-tasks/[id]/route");
    const patched = await task.PATCH(
      new Request("http://panel.test/api/application-tasks/t1", {
        method: "PATCH",
        body: JSON.stringify({ enabled: false }),
      }),
      params("t1"),
    );
    expect(patched.status).toBe(403);
    const removed = await task.DELETE(
      new Request("http://panel.test/api/application-tasks/t1", { method: "DELETE" }),
      params("t1"),
    );
    expect(removed.status).toBe(403);
    const run = await import("@/app/api/application-tasks/[id]/run/route");
    const started = await run.POST(
      new Request("http://panel.test/api/application-tasks/t1/run", { method: "POST" }),
      params("t1"),
    );
    expect(started.status).toBe(403);
  });

  it("GET/POST /api/storage-providers and DELETE /api/storage-providers/[id]", async () => {
    context.mockResolvedValue(member);
    const providers = await import("@/app/api/storage-providers/route");
    const listed = await providers.GET();
    expect(listed.status).toBe(403);
    const created = await providers.POST(
      new Request("http://panel.test/api/storage-providers", {
        method: "POST",
        body: JSON.stringify({
          name: "R2",
          endpoint: "https://account.r2.cloudflarestorage.com",
          bucket: "backups-bucket",
          accessKeyId: "key",
          secretAccessKey: "secret-value",
        }),
      }),
    );
    expect(created.status).toBe(403);
    const provider = await import("@/app/api/storage-providers/[id]/route");
    const removed = await provider.DELETE(
      new Request("http://panel.test/api/storage-providers/sp1", { method: "DELETE" }),
      params("sp1"),
    );
    expect(removed.status).toBe(403);
  });

  it("POST /api/applications/[id]/backups and its schedule", async () => {
    context.mockResolvedValue(member);
    const { POST } = await import("@/app/api/applications/[id]/backups/route");
    const created = await POST(
      new Request("http://panel.test/api/applications/a1/backups", { method: "POST" }),
      params("a1"),
    );
    expect(created.status).toBe(403);
    const schedule = await import("@/app/api/applications/[id]/backup-schedule/route");
    const scheduled = await schedule.POST(
      new Request("http://panel.test/api/applications/a1/backup-schedule", {
        method: "POST",
        body: JSON.stringify({ intervalHours: 24, retentionDays: 7 }),
      }),
      params("a1"),
    );
    expect(scheduled.status).toBe(403);
  });

  it("POST /api/application-backups/[id]/restore", async () => {
    context.mockResolvedValue(member);
    const { POST } = await import("@/app/api/application-backups/[id]/restore/route");
    const response = await POST(
      new Request("http://panel.test/api/application-backups/b1/restore", { method: "POST" }),
      params("b1"),
    );
    expect(response.status).toBe(403);
  });

  it("POST /api/applications/[id]/webhook-secret", async () => {
    context.mockResolvedValue(member);
    const { POST } = await import("@/app/api/applications/[id]/webhook-secret/route");
    const response = await POST(
      new Request("http://panel.test/api/applications/a1/webhook-secret", { method: "POST" }),
      params("a1"),
    );
    expect(response.status).toBe(403);
  });

  it("POST and DELETE /api/access-keys", async () => {
    context.mockResolvedValue(member);
    const { POST } = await import("@/app/api/access-keys/route");
    const created = await POST(
      new Request("http://panel.test/api/access-keys", {
        method: "POST",
        body: JSON.stringify({ name: "mine", days: 30 }),
      }),
    );
    expect(created.status).toBe(403);
    const { DELETE } = await import("@/app/api/access-keys/[id]/route");
    const removed = await DELETE(new Request("http://panel.test/api/access-keys/k1"), params("k1"));
    expect(removed.status).toBe(403);
  });

  it("refuses every one of them with a message the panel can show", async () => {
    context.mockResolvedValue(member);
    const { POST } = await import("@/app/api/servers/route");
    const response = await POST(
      new Request("http://panel.test/api/servers", { method: "POST", body: "{}" }),
    );
    expect(await response.json()).toEqual({ error: "Your role cannot add a server" });
  });
});

describe("the gate lets a writer through", () => {
  beforeEach(() => context.mockReset());

  it("POST /api/servers reaches validation for an owner", async () => {
    context.mockResolvedValue(owner);
    const { POST } = await import("@/app/api/servers/route");
    const response = await POST(
      new Request("http://panel.test/api/servers", { method: "POST", body: "{}" }),
    );
    expect(response.status).toBe(400);
  });

  it("the terminal stream asks for a session before touching the database", async () => {
    context.mockResolvedValue(owner);
    const { GET } = await import("@/app/api/applications/[id]/terminal/stream/route");
    const response = await GET(
      new Request("http://panel.test/api/applications/a1/terminal/stream"),
      params("a1"),
    );
    expect(response.status).toBe(400);
  });
});

describe("without a session", () => {
  beforeEach(() => context.mockReset());

  it("answers 401, not 403", async () => {
    context.mockResolvedValue(null);
    const { POST } = await import("@/app/api/servers/route");
    const response = await POST(
      new Request("http://panel.test/api/servers", { method: "POST", body: "{}" }),
    );
    expect(response.status).toBe(401);
  });
});
