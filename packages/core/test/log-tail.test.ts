import { describe, expect, it } from "vitest";
import { tailOfLog } from "../src/log-tail";

describe("tailOfLog", () => {
  it("keeps the last lines and says how many it left out", () => {
    expect(tailOfLog("one\ntwo\nthree\n", { lines: 2, chars: 100 })).toEqual({
      text: "two\nthree",
      omitted: 1,
    });
  });

  it("stops at the size limit on a whole line", () => {
    const tail = tailOfLog("aaaa\nbbbb\ncccc", { lines: 10, chars: 9 });
    expect(tail).toEqual({ text: "bbbb\ncccc", omitted: 1 });
  });

  it("cuts a single line that is longer than everything allowed", () => {
    expect(tailOfLog("x".repeat(50), { lines: 10, chars: 8 })).toEqual({
      text: "x".repeat(8),
      omitted: 0,
    });
  });

  it("drops colour codes, and reads an empty log as empty", () => {
    expect(tailOfLog("\u001b[32mok\u001b[0m", { lines: 5, chars: 50 }).text).toBe("ok");
    expect(tailOfLog("", { lines: 5, chars: 50 })).toEqual({ text: "", omitted: 0 });
  });
});
