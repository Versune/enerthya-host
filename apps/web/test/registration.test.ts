import { describe, expect, it } from "vitest";
import { registrationAllowed } from "@/lib/registration";

describe("registrationAllowed", () => {
  it("lets the first account claim the install", () => {
    expect(registrationAllowed(0)).toBe(true);
  });

  it("closes the door once an account exists", () => {
    expect(registrationAllowed(1)).toBe(false);
    expect(registrationAllowed(40)).toBe(false);
  });
});
