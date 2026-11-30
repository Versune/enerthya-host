import { beforeEach, describe, expect, it, vi } from "vitest";

const countUsers = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/db")>();
  return {
    ...actual,
    getDb: () => ({}),
    countUsers: () => countUsers(),
  };
});

const { signUpGate } = await import("@/lib/registration");

describe("signUpGate", () => {
  beforeEach(() => {
    countUsers.mockReset();
  });

  it("marks the first account as the install claim", async () => {
    countUsers.mockResolvedValue(0);
    await expect(signUpGate()).resolves.toEqual({
      allowed: true,
      claim: true,
    });
  });

  it("closes every account after the first, whatever the address", async () => {
    countUsers.mockResolvedValue(1);
    await expect(signUpGate()).resolves.toEqual({
      allowed: false,
      claim: false,
    });
  });
});
