import { describe, expect, it } from "vitest";
import { MAX_NOTIFY_TEXT_BYTES, splitForNotify } from "../src/notify-size";

const jsonBytes = (text: string) => Buffer.byteLength(JSON.stringify(text)) - 2;

describe("splitForNotify", () => {
  it("leaves what already fits in one piece", () => {
    expect(splitForNotify("hello")).toEqual(["hello"]);
    expect(splitForNotify("")).toEqual([]);
  });

  it.each([
    ["plain text", "line\r\n".repeat(20_000)],
    ["control characters", "\u001b[0m\u0000".repeat(5_000)],
    ["emoji", "😀é".repeat(5_000)],
  ])("keeps every piece within the limit and loses nothing: %s", (_name, text) => {
    const pieces = splitForNotify(text);
    expect(pieces.length).toBeGreaterThan(1);
    for (const piece of pieces) expect(jsonBytes(piece)).toBeLessThanOrEqual(MAX_NOTIFY_TEXT_BYTES);
    expect(pieces.join("")).toBe(text);
    // Half of a pair would come out as a replacement character.
    for (const piece of pieces) expect(Buffer.from(piece).toString()).toBe(piece);
  });
});
