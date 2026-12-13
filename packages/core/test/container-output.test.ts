import { describe, expect, it } from "vitest";
import { readContainerOutput } from "../src/runtime";

/** One frame the way the runtime sends it without a TTY. */
function frame(stream: 1 | 2, text: string): Buffer {
  const body = Buffer.from(text);
  const header = Buffer.alloc(8);
  header[0] = stream;
  header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, body]);
}

const client = (logs: () => Promise<Buffer>) => ({ getContainer: () => ({ logs }) }) as never;

describe("readContainerOutput", () => {
  it("reads both streams, and a character split between two frames", async () => {
    const accent = Buffer.from("é");
    const split = Buffer.concat([
      frame(1, "listening\n"),
      frame(2, "caf"),
      Buffer.concat([frame(2, "x").subarray(0, 7), Buffer.from([1]), accent.subarray(0, 1)]),
      Buffer.concat([frame(2, "x").subarray(0, 7), Buffer.from([1]), accent.subarray(1)]),
      frame(2, "\n\n"),
    ]);
    expect(
      await readContainerOutput(
        client(async () => split),
        "c1",
      ),
    ).toEqual(["listening", "café"]);
  });

  it("bounds what it keeps, and never fails the caller", async () => {
    const many = frame(1, `${"x".repeat(5_000)}\n`.repeat(100));
    const lines = await readContainerOutput(
      client(async () => many),
      "c1",
    );
    expect(lines).toHaveLength(40);
    expect(lines[0]?.length).toBeLessThan(600);
    expect(
      await readContainerOutput(
        client(async () => {
          throw new Error("no such container");
        }),
        "c1",
      ),
    ).toEqual([]);
  });
});
