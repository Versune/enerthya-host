import { describe, expect, it } from "vitest";
import { generateAccessKey, hashAccessKey, isAccessKey } from "../src/access-key";

describe("access keys", () => {
  it("are different every time, and stored only as their hash", () => {
    const first = generateAccessKey();
    const second = generateAccessKey();
    expect(first.key).not.toBe(second.key);
    expect(isAccessKey(first.key)).toBe(true);
    expect(first.hash).toBe(hashAccessKey(first.key));
    expect(first.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.key.endsWith(first.hint)).toBe(true);
    expect(first.hint).toHaveLength(4);
  });

  it.each([
    "",
    "enerthya_",
    "enerthya_short",
    `enerthya_${"a".repeat(44)}`,
    `other_${"a".repeat(43)}`,
    `enerthya_${"a".repeat(42)}\n`,
  ])("refuses what is not a key before looking it up: %j", (value) => {
    expect(isAccessKey(value)).toBe(false);
  });
});
