import { describe, expect, it } from "vitest";
import { describeRestoredTables } from "../src/backup-note";

describe("describeRestoredTables", () => {
  it("uses the singular for one table", () => {
    expect(describeRestoredTables(1)).toBe("1 table restored");
  });

  it("uses the plural for zero and many", () => {
    expect(describeRestoredTables(0)).toBe("0 tables restored");
    expect(describeRestoredTables(2)).toBe("2 tables restored");
  });
});
