import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import { updateApplicationSettings } from "../src/applications";
import type { Database } from "../src/client";
import * as schema from "../src/schema";

function recordingDb(answer: { updated: boolean; exists: boolean }) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = drizzle(
    async (sql, params) => {
      queries.push({ sql, params });
      const hit = sql.startsWith("update") ? answer.updated : answer.exists;
      return { rows: hit ? [["app-1"]] : [] };
    },
    { schema },
  );
  return { db: db as unknown as Database, queries };
}

const values = { name: "Shop", sourceType: "image" as const, dockerImage: "shop:2", port: 8080 };

describe("updateApplicationSettings", () => {
  it("scopes the write to the organization and to an application with nothing in flight", async () => {
    const { db, queries } = recordingDb({ updated: true, exists: true });

    expect(await updateApplicationSettings(db, "org-1", "app-1", values)).toBe("updated");
    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toMatch(/^update "application" .*not exists \(select/s);
    expect(queries[0]?.params).toEqual(
      expect.arrayContaining(["org-1", "app-1", "queued", "building", "deploying", "healthcheck"]),
    );
    expect(queries[0]?.sql).not.toContain('"slug" =');
  });

  it("reports a deployment in flight apart from an application that is not there", async () => {
    const busy = recordingDb({ updated: false, exists: true });
    expect(await updateApplicationSettings(busy.db, "org-1", "app-1", values)).toBe("busy");

    const missing = recordingDb({ updated: false, exists: false });
    expect(await updateApplicationSettings(missing.db, "org-2", "app-1", values)).toBe("missing");
  });
});
