import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../src/client";
import * as schema from "../src/schema";
import { patchLocalServers } from "../src/servers";

function recordingDb() {
  const queries: string[] = [];
  const db = drizzle(
    async (sql) => {
      queries.push(sql);
      return { rows: [] };
    },
    { schema },
  );
  return { db: db as unknown as Database, queries };
}

describe("patchLocalServers", () => {
  it("updates the rows marked as local and nothing else", async () => {
    const { db, queries } = recordingDb();

    expect(await patchLocalServers(db, { status: "ready" })).toBe(0);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^update "server" set/);
    expect(queries[0]).toContain('"is_local" =');
  });
});
