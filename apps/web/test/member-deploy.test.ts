import { beforeEach, describe, expect, it, vi } from "vitest";

const { context, startDeployment, startRollback } = vi.hoisted(() => ({
  context: vi.fn(),
  startDeployment: vi.fn(),
  startRollback: vi.fn(),
}));

vi.mock("@/lib/current-org", () => ({ currentOrganization: () => context() }));

vi.mock("@/lib/deployments", () => ({
  startDeployment,
  startRollback,
  DeploymentQuotaError: class DeploymentQuotaError extends Error {},
  QueueUnavailableError: class QueueUnavailableError extends Error {},
  RollbackUnavailableError: class RollbackUnavailableError extends Error {},
  TargetUnavailableError: class TargetUnavailableError extends Error {},
}));

const member = {
  session: {
    user: { id: "user_1", name: "Member One", email: "member@example.com" },
    session: { activeOrganizationId: "org_1" },
  },
  organization: { id: "org_1", name: "Acme", slug: "acme" },
  role: "member" as const,
  canDeploy: true,
};

const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("a member may deploy and roll back, and the requester is recorded", () => {
  beforeEach(() => {
    context.mockReset();
    startDeployment.mockReset();
    startRollback.mockReset();
    context.mockResolvedValue(member);
    startDeployment.mockResolvedValue("d1");
    startRollback.mockResolvedValue("r1");
  });

  it("POST deploy queues it and records the member", async () => {
    const { POST } = await import("@/app/api/applications/[id]/deploy/route");
    const response = await POST(
      new Request("http://panel.test/api/applications/a1/deploy", { method: "POST" }),
      params("a1"),
    );
    expect(response.status).toBe(202);
    expect(startDeployment).toHaveBeenCalledWith("org_1", "a1", "Member One <member@example.com>");
  });

  it("refuses a member without the permission", async () => {
    context.mockResolvedValue({ ...member, canDeploy: false });
    const { POST } = await import("@/app/api/applications/[id]/deploy/route");
    const response = await POST(
      new Request("http://panel.test/api/applications/a1/deploy", { method: "POST" }),
      params("a1"),
    );
    expect(response.status).toBe(403);
    expect(startDeployment).not.toHaveBeenCalled();
  });

  it("POST rollback queues it and records the member", async () => {
    const { POST } = await import("@/app/api/applications/[id]/rollback/route");
    const response = await POST(
      new Request("http://panel.test/api/applications/a1/rollback", { method: "POST" }),
      params("a1"),
    );
    expect(response.status).toBe(202);
    expect(startRollback).toHaveBeenCalledWith("org_1", "a1", "Member One <member@example.com>");
  });
});
