import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../src/client";
import { pruneExpiredDeploymentLogs } from "../src/deployments";
import { pruneExpiredRuntimeLogs } from "../src/runtime-logs";
import * as schema from "../src/schema";

describe("log retention", () => {
  it.each([
    ["deployment", pruneExpiredDeploymentLogs],
    ["container", pruneExpiredRuntimeLogs],
  ])("types the current time in the %s log cutoff", async (_name, prune) => {
    const queries: { sql: string; params: unknown[] }[] = [];
    const db = drizzle(
      async (sql, params) => {
        queries.push({ sql, params });
        return { rows: [] };
      },
      { schema },
    );

    await prune(db as unknown as Database, new Date("2026-12-18T16:00:00Z"));

    // Without the cast Postgres takes the parameter for an interval and fails the sweep.
    expect(queries[0]?.sql).toMatch(/\$\d+::timestamptz - make_interval\(days => /);
    expect(queries[0]?.params).toContain("2026-12-18T16:00:00.000Z");
  });
});
