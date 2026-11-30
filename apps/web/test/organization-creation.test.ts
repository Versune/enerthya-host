import { beforeEach, describe, expect, it, vi } from "vitest";

const countUsers = vi.fn();
const hasPendingInvitation = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/db")>();
  return {
    ...actual,
    getDb: () => ({}),
    countUsers: () => countUsers(),
    hasPendingInvitation: (...args: unknown[]) => hasPendingInvitation(...args),
  };
});

const { signUpGate } = await import("@/lib/registration");

describe("signUpGate", () => {
  beforeEach(() => {
    countUsers.mockReset();
    hasPendingInvitation.mockReset();
  });

  it("marks the first account as the install claim", async () => {
    countUsers.mockResolvedValue(0);
    await expect(signUpGate("owner@example.test")).resolves.toEqual({
      allowed: true,
      claim: true,
    });
    expect(hasPendingInvitation).not.toHaveBeenCalled();
  });

  it("admits an invited address without the claim", async () => {
    countUsers.mockResolvedValue(1);
    hasPendingInvitation.mockResolvedValue(true);
    await expect(signUpGate("invitee@example.test")).resolves.toEqual({
      allowed: true,
      claim: false,
    });
  });

  it("closes an uninvited address after the first account", async () => {
    countUsers.mockResolvedValue(1);
    hasPendingInvitation.mockResolvedValue(false);
    await expect(signUpGate("stranger@example.test")).resolves.toEqual({
      allowed: false,
      claim: false,
    });
  });
});
