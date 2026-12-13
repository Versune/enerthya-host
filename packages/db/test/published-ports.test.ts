import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../src/client";
import { updateDatabasePorts, updateDeploymentPorts } from "../src/published-ports";
import * as schema from "../src/schema";

function recordingDb(rows: unknown[][]) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = drizzle(
    async (sql, params) => {
      queries.push({ sql, params });
      return { rows: sql.startsWith("select") ? rows : [] };
    },
    { schema },
  );
  const updates = () => queries.filter((query) => query.sql.startsWith("update"));
  return { db: db as unknown as Database, queries, updates };
}

describe("updateDeploymentPorts", () => {
  it("stores only a port that moved, on the container that was observed", async () => {
    const { db, queries, updates } = recordingDb([
      ["dep-moved", "c-1", 32768],
      ["dep-same", "c-2", 32769],
      ["dep-stray", "c-current", 32770],
    ]);

    expect(
      await updateDeploymentPorts(db, [
        { id: "dep-moved", containerId: "c-1", port: 32801 },
        { id: "dep-same", containerId: "c-2", port: 32769 },
        { id: "dep-stray", containerId: "c-old", port: 32802 },
      ]),
    ).toEqual(["dep-moved"]);
    expect(queries[0]?.params).toContain("running");
    expect(updates()).toHaveLength(1);
    expect(updates()[0]?.params).toEqual([32801, "dep-moved", "c-1"]);
  });

  it("asks the database nothing when no container is running", async () => {
    const { db, queries } = recordingDb([]);
    expect(await updateDeploymentPorts(db, [])).toEqual([]);
    expect(await updateDatabasePorts(db, [])).toEqual([]);
    expect(queries).toEqual([]);
  });
});

describe("updateDatabasePorts", () => {
  it("stores the port the connection string needs", async () => {
    const { db, updates } = recordingDb([["db-1", 32768]]);
    expect(await updateDatabasePorts(db, [{ id: "db-1", port: 32900 }])).toEqual(["db-1"]);
    expect(updates()).toHaveLength(1);
    expect(updates()[0]?.params).toEqual(expect.arrayContaining([32900, "db-1"]));
  });
});
