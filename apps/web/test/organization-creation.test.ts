import { beforeEach, describe, expect, it, vi } from "vitest";

const countUsers = vi.fn();
const selectInvitation = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/db")>();
  return {
    ...actual,
    getDb: () => ({}),
    countUsers: () => countUsers(),
    selectInvitation: (_db: unknown, id: string) => selectInvitation(id),
  };
});

const { signUpGate } = await import("@/lib/registration");

describe("signUpGate", () => {
  beforeEach(() => {
    countUsers.mockReset();
    selectInvitation.mockReset();
  });

  it("marks the first account as the install claim", async () => {
    countUsers.mockResolvedValue(0);
    await expect(signUpGate()).resolves.toEqual({
      allowed: true,
      claim: true,
    });
  });

  it("closes every account after the first when no invitation is named", async () => {
    countUsers.mockResolvedValue(1);
    await expect(signUpGate({ email: "invited@example.com" })).resolves.toEqual({
      allowed: false,
      claim: false,
    });
    expect(selectInvitation).not.toHaveBeenCalled();
  });

  const invitation = {
    email: "Invited@example.com",
    status: "pending",
    expiresAt: new Date(Date.now() + 60_000),
  };
  const request = { email: "invited@example.com", invitationId: "invite-1" };

  it("admits the invited address with its link, without claiming the install", async () => {
    countUsers.mockResolvedValue(1);
    selectInvitation.mockResolvedValue(invitation);
    await expect(signUpGate(request)).resolves.toEqual({ allowed: true, claim: false });
    expect(selectInvitation).toHaveBeenCalledWith("invite-1");
  });

  it.each([
    ["another address", invitation, { ...request, email: "other@example.com" }],
    ["an unknown invitation", null, request],
    ["a cancelled invitation", { ...invitation, status: "canceled" }, request],
    ["a used invitation", { ...invitation, status: "accepted" }, request],
    ["an expired invitation", { ...invitation, expiresAt: new Date(0) }, request],
    ["an id that is not a string", invitation, { ...request, invitationId: { ne: "" } }],
  ])("refuses %s", async (_case, row, input) => {
    countUsers.mockResolvedValue(1);
    selectInvitation.mockResolvedValue(row);
    await expect(signUpGate(input)).resolves.toEqual({ allowed: false, claim: false });
  });
});
