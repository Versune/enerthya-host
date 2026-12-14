import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../src/client";
import {
  insertDomain,
  selectDomainRoutes,
  selectDomainsToCheck,
  selectServedDomains,
} from "../src/domains";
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
    const { db, queries } = recordingDb(() => [["stack.example.com", "app-1", 32001, true]]);

    expect(await selectDomainRoutes(db)).toEqual([{ hostname: "stack.example.com", port: 32001 }]);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.params).toEqual(["running", "web", "compose"]);
  });

  it("routes every hostname to the newest running deployment", async () => {
    const { db } = recordingDb(() => [
      ["a.example.com", "app-1", 32002, true],
      ["b.example.com", "app-1", 32002, null],
      ["a.example.com", "app-1", 32001, true],
      ["b.example.com", "app-1", 32001, null],
    ]);

    expect(await selectDomainRoutes(db)).toEqual([
      { hostname: "a.example.com", port: 32002 },
      { hostname: "b.example.com", port: 32002 },
    ]);
  });

  it("publishes nothing for an application now served by a remote host", async () => {
    const { db } = recordingDb(() => [
      ["moved.example.com", "app-1", 32002, false],
      ["here.example.com", "app-2", 32003, true],
      ["moved.example.com", "app-1", 32001, true],
    ]);

    expect(await selectDomainRoutes(db)).toEqual([{ hostname: "here.example.com", port: 32003 }]);
  });

  it("routes an application that came back from a remote host", async () => {
    const { db } = recordingDb(() => [
      ["back.example.com", "app-1", 32002, true],
      ["back.example.com", "app-1", 32001, false],
    ]);

    expect(await selectDomainRoutes(db)).toEqual([{ hostname: "back.example.com", port: 32002 }]);
  });
});

describe("the routes of a remote server", () => {
  const onEdge = [false, "srv-1", "edge", "198.51.100.7", true] as const;
  const onOther = [false, "srv-2", "other", "198.51.100.8", false] as const;
  const here = [true, "srv-local", "This machine", "127.0.0.1", false] as const;
  const rows = [
    ["edge.example.com", "app-1", 32001, ...onEdge],
    ["other.example.com", "app-2", 32001, ...onOther],
    ["here.example.com", "app-3", 32001, ...here],
    // app-1 ran here before, and app-3 ran on the edge.
    ["edge.example.com", "app-1", 31000, ...here],
    ["here.example.com", "app-3", 31000, ...onEdge],
  ];

  it("gives each server its own domains, and never an older deployment's", async () => {
    const { db } = recordingDb(() => rows);
    expect(await selectDomainRoutes(db, "srv-1")).toEqual([
      { hostname: "edge.example.com", port: 32001 },
    ]);
    expect(await selectDomainRoutes(db, "srv-2")).toEqual([
      { hostname: "other.example.com", port: 32001 },
    ]);
    expect(await selectDomainRoutes(db)).toEqual([{ hostname: "here.example.com", port: 32001 }]);
  });

  it("does not fall back to this machine when the remote deployment has no port", async () => {
    const { db } = recordingDb(() => [
      ["edge.example.com", "app-1", null, ...onEdge],
      ["edge.example.com", "app-1", 31000, ...here],
    ]);
    expect(await selectServedDomains(db)).toEqual([]);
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

describe("selectDomainsToCheck", () => {
  it("asks often about a domain that does not work yet, and rarely about one that does", async () => {
    const { db, queries } = recordingDb(() => [["dom-1", "app.example.com", "pending"]]);
    const now = new Date("2026-12-13T12:00:00Z");

    expect(await selectDomainsToCheck(db, now)).toEqual([
      { id: "dom-1", hostname: "app.example.com", status: "pending" },
    ]);
    expect(queries[0]?.sql).toMatch(/"last_checked_at" is null or/);
    expect(queries[0]?.sql).toMatch(/nulls first/);
    expect(queries[0]?.params.slice(0, 3)).toEqual([
      "active",
      "2026-12-13T11:59:30.000Z",
      "2026-12-13T11:50:00.000Z",
    ]);
  });
});
