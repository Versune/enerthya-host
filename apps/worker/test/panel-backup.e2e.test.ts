import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PANEL_BACKUP_EXCLUDED } from "@enerthya/core/panel-backup";
import { putObject, s3ConfigFromEnv } from "@enerthya/core/s3";
import { getDb, panelBackups, selectPanelBackup } from "@enerthya/db";
import { afterAll, beforeAll, expect, it } from "vitest";
import { parseTableRows, TABLE_ROWS_QUERY } from "../src/database-snapshot";
import { runPanelBackupDrill } from "../src/panel-backup";

/**
 * Real end-to-end drill: a dump of a real Postgres, fetched from a stand-in
 * bucket, restored by the worker into a throwaway server. Needs Docker. Off by
 * default so CI stays light: `DRILL_E2E=1` plus DATABASE_URL and ENERTHYA_S3_*
 * pointing at a throwaway Postgres and an S3-compatible endpoint.
 */

const PG = `drill-e2e-pg-${process.pid}`;
const PORT = 55432;
const ID = "e2e-drill";
const DIRECTORY = join(tmpdir(), "enerthya-e2e-drill");
const servers: Server[] = [];

const psql = (sql: string): string =>
  execFileSync(
    "docker",
    ["exec", PG, "psql", "-U", "postgres", "-d", "enerthya", "-tA", "-F", "\t", "-c", sql],
    {
      encoding: "utf8",
    },
  );

/**
 * A stand-in for the bucket: path-style, two verbs, no signature check. The
 * point is the round trip and the restore, not the protocol.
 */
function bucketServer(): Server {
  const objects = new Map<string, Buffer>();
  return createServer((req, res) => {
    const key = req.url ?? "/";
    if (req.method === "PUT") {
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        objects.set(key, Buffer.concat(chunks));
        res.writeHead(200, { ETag: '"e2e"' });
        res.end();
      });
      return;
    }
    if (req.method === "GET") {
      const body = objects.get(key);
      if (!body) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(body);
      return;
    }
    res.writeHead(405);
    res.end();
  });
}

async function waitReady(container: string, check: string[], timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      execFileSync("docker", ["exec", container, ...check]);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(`${container} did not become ready`);
}

beforeAll(async () => {
  if (process.env.DRILL_E2E !== "1") return;
  {
    await mkdir(DIRECTORY, { recursive: true });
    execFileSync("docker", [
      "run",
      "-d",
      "--name",
      PG,
      "-p",
      `${PORT}:5432`,
      "-e",
      "POSTGRES_PASSWORD=pass",
      "-e",
      "POSTGRES_DB=enerthya",
      "postgres:17-alpine",
    ]);
    const bucket = bucketServer();
    await new Promise<void>((resolve) => bucket.listen(59000, "127.0.0.1", resolve));
    servers.push(bucket);

    await waitReady(PG, ["pg_isready", "-U", "postgres", "-d", "enerthya"]);

    // A clean schema, whatever was left in the container.
    execFileSync("docker", [
      "exec",
      PG,
      "psql",
      "-U",
      "postgres",
      "-d",
      "enerthya",
      "-q",
      "-c",
      "drop schema if exists public cascade; create schema public;",
    ]);

    // The migrations, in order, without drizzle-kit: the test only needs the
    // schema to exist, and psql shows the failing statement if it does not.
    const migrations = new URL("../../../packages/db/drizzle/", import.meta.url);
    for (const file of readdirSync(migrations)
      .filter((name) => name.endsWith(".sql"))
      .sort()) {
      execFileSync(
        "docker",
        [
          "exec",
          "-i",
          PG,
          "psql",
          "-U",
          "postgres",
          "-d",
          "enerthya",
          "-q",
          "-v",
          "ON_ERROR_STOP=1",
          "-f",
          "-",
        ],
        {
          input: readFileSync(new URL(file, migrations), "utf8"),
        },
      );
    }

    execFileSync(
      "docker",
      ["exec", "-i", PG, "psql", "-U", "postgres", "-d", "enerthya", "-v", "ON_ERROR_STOP=1"],
      {
        input: `
      create table public.widget (id int primary key, label text);
      create table public.audit_log (id int primary key, note text);
      insert into public.widget values (1, 'a'), (2, 'b');
      insert into public.audit_log values (1, 'e2e');
    `,
        stdio: ["pipe", "inherit", "inherit"],
      },
    );

    // The row first, so the dump and the counts it carries describe the same state.
    await getDb()
      .insert(panelBackups)
      .values({
        id: ID,
        status: "succeeded",
        destination: "s3",
        storagePath: `s3://backups/panel-backups/${ID}.dump`,
        sourceImage: "postgres:17-alpine",
        verifiedAt: new Date(),
        createdAt: new Date(Date.now() - 48 * 3_600_000),
      });

    const counts = parseTableRows(psql(TABLE_ROWS_QUERY));
    const expected = counts.map((entry) =>
      (PANEL_BACKUP_EXCLUDED as readonly string[]).includes(entry.table)
        ? { ...entry, rows: 0 }
        : entry,
    );
    await getDb()
      .$client`update panel_backup set table_counts = ${JSON.stringify(expected)}::jsonb where id = ${ID}`;

    const dump = execFileSync("docker", [
      "exec",
      PG,
      "pg_dump",
      "-U",
      "postgres",
      "-d",
      "enerthya",
      "-Fc",
      ...PANEL_BACKUP_EXCLUDED.map((table) => `--exclude-table-data=public.${table}`),
    ]);
    await writeFile(join(DIRECTORY, `${ID}.dump`), dump);
    const config = s3ConfigFromEnv();
    if (!config)
      throw new Error("The test needs ENERTHYA_S3_ENDPOINT and the rest of the bucket settings.");
    await putObject(config, `panel-backups/${ID}.dump`, dump);
  }
}, 300_000);

afterAll(async () => {
  for (const server of servers) await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const name of [PG]) {
    try {
      execFileSync("docker", ["rm", "-f", name]);
    } catch {
      /* already gone */
    }
  }
});

it.skipIf(process.env.DRILL_E2E !== "1")(
  "restores a copy out of the bucket into a throwaway server",
  async () => {
    await runPanelBackupDrill();

    const row = await selectPanelBackup(getDb(), ID);
    expect(row?.drillState).toBe("succeeded");
    expect(row?.drilledAt).toBeInstanceOf(Date);
    expect(row?.drillNote).toMatch(/^\d+ tables?, \d[\d,]* rows matched$/);
  },
);
