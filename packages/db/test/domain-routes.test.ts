import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../src/client";
import { insertDomain, selectDomainRoutes } from "../src/domains";
import * as schema from "../src/schema";

type Query = { sql: string; params: unknown[] };

/** Records the SQL the real query builder produces and answers with fixed rows. */
function recordingDb(answer: (query: Query) => unknown[][]) {
  const queries: Query[] = [];
  const db = drizzle(
    async (sql, params) => {
      const query = { sql, params };
      queries.push(query);
      return { rows: answer(query) };
    },
    { schema },
  );
  return { db: db as unknown as Database, queries };
}

describe("selectDomainRoutes", () => {
  it("asks for web and compose applications, and not for background services", async () => {
    const { db, queries } = recordingDb(() => [["stack.example.com", "app-1", 32001]]);

    expect(await selectDomainRoutes(db)).toEqual([{ hostname: "stack.example.com", port: 32001 }]);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.params).toEqual(["running", "web", "compose"]);
  });

  it("routes every hostname to the newest running deployment", async () => {
    const { db } = recordingDb(() => [
      ["a.example.com", "app-1", 32002],
      ["b.example.com", "app-1", 32002],
      ["a.example.com", "app-1", 32001],
      ["b.example.com", "app-1", 32001],
    ]);

    expect(await selectDomainRoutes(db)).toEqual([
      { hostname: "a.example.com", port: 32002 },
      { hostname: "b.example.com", port: 32002 },
    ]);
  });
});

describe("insertDomain", () => {
  it.each([
    ["web", true],
    ["compose", true],
    ["service", false],
  ])("a %s application accepts a domain: %s", async (kind, accepted) => {
    const { db, queries } = recordingDb(({ sql }) => {
      if (sql.startsWith("insert")) return [];
      return sql.startsWith('select "kind"') ? [[kind]] : [["app-1"]];
    });

    const stored = await insertDomain(db, "org-1", {
      id: "domain-1",
      applicationId: "app-1",
      hostname: "app.example.com",
    });

    expect(stored).toBe(accepted);
    expect(queries.some(({ sql }) => sql.startsWith("insert"))).toBe(accepted);
  });
});
