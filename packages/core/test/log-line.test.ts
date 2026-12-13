import { describe, expect, it } from "vitest";
import { boundLogLine, MAX_NOTIFY_LINE_CHARS } from "../src/runtime";

describe("boundLogLine", () => {
  it("keeps a short line unchanged", () => {
    expect(boundLogLine("hello")).toBe("hello");
  });

  it("truncates with a marker and stays under the byte budget", () => {
    const line = "x".repeat(MAX_NOTIFY_LINE_CHARS + 10);
    const bounded = boundLogLine(line);
    expect(bounded.endsWith(" … [truncated]")).toBe(true);
    expect(bounded.length).toBe(MAX_NOTIFY_LINE_CHARS + " … [truncated]".length);
    expect(Buffer.byteLength(JSON.stringify({ line: bounded }))).toBeLessThan(7900);
  });

  it("stays under the budget for four-byte characters", () => {
    const line = "😀".repeat(MAX_NOTIFY_LINE_CHARS + 10);
    expect(Buffer.byteLength(JSON.stringify({ line: boundLogLine(line) }))).toBeLessThan(7900);
  });

  it("stays under the budget for control characters, six bytes each in JSON", () => {
    const line = "\u001b".repeat(MAX_NOTIFY_LINE_CHARS);
    expect(Buffer.byteLength(JSON.stringify({ line }))).toBeGreaterThan(8000);
    const bounded = boundLogLine(line);
    expect(bounded.endsWith(" … [truncated]")).toBe(true);
    expect(Buffer.byteLength(JSON.stringify({ line: bounded }))).toBeLessThan(7900);
  });
});
