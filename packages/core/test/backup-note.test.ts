import { describe, expect, it } from "vitest";
import {
  compareTableRows,
  describeRestoredTables,
  describeVerifiedRestore,
  restoreDatabaseName,
} from "../src/backup-note";

describe("describeRestoredTables", () => {
  it("uses the singular for one table", () => {
    expect(describeRestoredTables(1)).toBe("1 table restored");
  });

  it("uses the plural for zero and many", () => {
    expect(describeRestoredTables(0)).toBe("0 tables restored");
    expect(describeRestoredTables(2)).toBe("2 tables restored");
  });
});

describe("describeVerifiedRestore", () => {
  it("counts the tables and the rows", () => {
    expect(
      describeVerifiedRestore([
        { table: "users", rows: 2 },
        { table: "projects", rows: 1 },
        { table: "empty", rows: 0 },
      ]),
    ).toBe("3 tables, 3 rows matched");
  });

  it("keeps the singular for one table with one row", () => {
    expect(describeVerifiedRestore([{ table: "only", rows: 1 }])).toBe("1 table, 1 row matched");
  });
});

describe("compareTableRows", () => {
  const source = [
    { table: "account", rows: 3 },
    { table: "project", rows: 0 },
  ];

  it("passes when every table came back with the same count", () => {
    expect(compareTableRows(source, [...source])).toBeNull();
  });

  it("fails when a table is missing from the restored copy", () => {
    expect(compareTableRows(source, [{ table: "account", rows: 3 }])).toBe(
      'the table "project" is missing from the restored copy',
    );
  });

  it("fails when the rows differ, even with the same table set", () => {
    expect(
      compareTableRows(source, [
        { table: "account", rows: 3 },
        { table: "project", rows: 7 },
      ]),
    ).toBe('the table "project" has 0 rows in the source and 7 in the restored copy');
  });

  it("fails when the restored copy carries an extra table", () => {
    expect(compareTableRows(source, [...source, { table: "leftover", rows: 1 }])).toBe(
      "the restored copy has 1 table(s) the source does not: leftover",
    );
  });
});

describe("restoreDatabaseName", () => {
  it("uses the first eight alphanumeric characters, lowercased", () => {
    expect(restoreDatabaseName("AbC-123-xyz-999")).toBe("restore_abc123xy");
  });

  it("is stable, so restoring the same dump twice reuses the target", () => {
    expect(restoreDatabaseName("0f2c1a9e-1111-2222")).toBe(
      restoreDatabaseName("0f2c1a9e-1111-2222"),
    );
  });

  it("stays inside what Postgres accepts when the id starts with punctuation", () => {
    expect(restoreDatabaseName("--ae12be34")).toBe("restore_ae12be34");
  });
});
