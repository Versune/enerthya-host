import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it } from "vitest";
import type { Database } from "../src/client";
import * as schema from "../src/schema";
import { removeServer } from "../src/servers";

function recordingDb(found: boolean) {
  const queries: string[] = [];
  const db = drizzle(
    async (sql) => {
      queries.push(sql);
      return { rows: found && sql.startsWith("select") ? [["srv-1"]] : [] };
    },
    { schema },
  );
  // pg-proxy has no transactions; the statements and their order are what is under test.
  const transactional = Object.assign(db, {
    transaction: (run: (tx: typeof db) => Promise<unknown>) => run(db),
  });
  return { db: transactional as unknown as Database, queries };
}

describe("removeServer", () => {
  it("fails the server's running deployments before the delete nulls their server id", async () => {
    const { db, queries } = recordingDb(true);

    expect(await removeServer(db, "org-1", "srv-1")).toBe(true);
    const update = queries.findIndex((sql) => sql.startsWith('update "deployment"'));
    const remove = queries.findIndex((sql) => sql.startsWith('delete from "server"'));
    expect(update).toBeGreaterThan(-1);
    expect(remove).toBeGreaterThan(update);
  });

  it("touches nothing for a server outside the organization", async () => {
    const { db, queries } = recordingDb(false);

    expect(await removeServer(db, "org-2", "srv-1")).toBe(false);
    expect(queries.some((sql) => /^(update|delete)/.test(sql))).toBe(false);
  });
});
