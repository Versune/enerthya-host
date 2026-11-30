import { describe, expect, it } from "vitest";
import { createLineWriter } from "../src/runtime";

function collect() {
  const lines: string[] = [];
  return { lines, write: createLineWriter((line) => lines.push(line)) };
}

describe("createLineWriter", () => {
  it("reassembles lines split across chunks", () => {
    const { lines, write } = collect();
    write(Buffer.from("hel"));
    write(Buffer.from("lo\nwor"));
    write(Buffer.from("ld\n"));
    expect(lines).toEqual(["hello", "world"]);
  });

  it("keeps an unterminated tail until the newline arrives", () => {
    const { lines, write } = collect();
    write(Buffer.from("partial"));
    expect(lines).toEqual([]);
    write(Buffer.from(" line\n"));
    expect(lines).toEqual(["partial line"]);
  });

  it("bounds an oversized unterminated line and marks the truncation", () => {
    const received: string[] = [];
    const write = createLineWriter((line) => received.push(line), 1024);
    write(Buffer.from(`${"a".repeat(2048)}\n`));
    expect(received[0]).toHaveLength(1024);
    expect(received[1]).toContain("truncated");
  });

  it("caps a complete line at 4000 characters", () => {
    const received: string[] = [];
    const write = createLineWriter((line) => received.push(line), 16 * 1024);
    write(Buffer.from(`${"b".repeat(5000)}\n`));
    expect(received[0]).toHaveLength(4000);
  });
});
