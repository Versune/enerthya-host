import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

/**
 * One Postgres pool per process. The web app and the worker each get their
 * own module instance, which is what we want: a request never shares a
 * transaction with a background job.
 */

export function createDb(url = databaseUrl()) {
  const sql = postgres(url, { max: 10 });
  return drizzle(sql, { schema });
}

export type Database = ReturnType<typeof createDb>;

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}

let cached: Database | undefined;

export function getDb(): Database {
  cached ??= createDb();
  return cached;
}

/** Check that the panel can reach the database and its authentication schema. */
export async function checkDatabaseReady(url: string | undefined): Promise<boolean> {
  if (!url) return false;
  try {
    const client = postgres(url, {
      max: 1,
      connect_timeout: 2,
      connection: { statement_timeout: 1500 },
    });
    try {
      await client`select 1 from "user" limit 1`;
      return true;
    } finally {
      await client.end({ timeout: 1 });
    }
  } catch {
    return false;
  }
}
