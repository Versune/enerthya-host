import type { TableRows } from "@enerthya/core/backup-note";
import { DATABASE_ENGINES, type ManagedEngine } from "@enerthya/core/database-engines";
import { execCapture, type RuntimeConnection } from "@enerthya/core/runtime";

const READY_TIMEOUT_MS = 90_000;

export function mysqlEnv(password: string): string[] {
  return [`MYSQL_PWD=${password}`];
}

/** Identifiers derived from backup ids or database names; anything else is refused. */
export function safeMysqlIdentifier(name: string): string {
  if (!/^[A-Za-z0-9_]+$/.test(name)) {
    throw new Error(`Invalid MySQL database name: ${name}`);
  }
  return name;
}

/** Polls `mysqladmin ping` until MySQL or MariaDB accepts connections. */
export async function waitForMysql(
  runtime: RuntimeConnection,
  containerId: string,
  admin: string,
  username: string,
  password: string,
): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const code = await execCapture(runtime.client, containerId, [
      admin,
      "ping",
      "-h",
      "127.0.0.1",
      "-u",
      username,
      `--password=${password}`,
      "--silent",
    ])
      .then((result) => result.code)
      .catch(() => 1);
    if (code === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("MySQL did not accept connections within 90s.");
}

/**
 * Counts rows of every base table of one MySQL/MariaDB database. The query
 * reads information_schema first and then counts each table by name, escaping
 * backticks so a table name cannot break out of its identifier.
 */
export async function mysqlTableRowCounts(
  runtime: RuntimeConnection,
  containerId: string,
  engine: ManagedEngine,
  database: string,
  username: string,
  password: string,
): Promise<TableRows[]> {
  const spec = DATABASE_ENGINES[engine];
  const env = mysqlEnv(password);
  const listing = await execCapture(
    runtime.client,
    containerId,
    [
      spec.client,
      "-u",
      username,
      "-N",
      "-B",
      "-e",
      "SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name",
      database,
    ],
    { env },
  );
  if (listing.code !== 0) {
    throw new Error(`Listing MySQL tables failed: ${listing.output.toString().slice(-300)}`);
  }
  const tables = listing.output
    .toString()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const rows: TableRows[] = [];
  for (const table of tables) {
    const escaped = table.replaceAll("`", "``");
    const counted = await execCapture(
      runtime.client,
      containerId,
      [
        spec.client,
        "-u",
        username,
        "-N",
        "-B",
        "-e",
        `SELECT COUNT(*) FROM \`${escaped}\``,
        database,
      ],
      { env },
    );
    if (counted.code !== 0) {
      throw new Error(
        `Counting rows of MySQL table ${table} failed: ${counted.output.toString().slice(-300)}`,
      );
    }
    rows.push({ table, rows: Number(counted.output.toString().trim()) });
  }
  return rows;
}

/**
 * Pipes a SQL dump file into a database. Paths, user and database pass through
 * environment variables read by a fixed script, so no value is interpolated
 * into the shell command.
 */
export async function mysqlRestoreFile(
  runtime: RuntimeConnection,
  containerId: string,
  engine: ManagedEngine,
  database: string,
  username: string,
  password: string,
  remotePath: string,
): Promise<void> {
  const spec = DATABASE_ENGINES[engine];
  const script = `exec ${spec.client} -u"$ENERTHYA_DB_USER" "$ENERTHYA_DB_NAME" < "$ENERTHYA_DB_FILE"`;
  const result = await execCapture(runtime.client, containerId, ["sh", "-c", script], {
    env: [
      ...mysqlEnv(password),
      `ENERTHYA_DB_USER=${username}`,
      `ENERTHYA_DB_NAME=${safeMysqlIdentifier(database)}`,
      `ENERTHYA_DB_FILE=${remotePath}`,
    ],
  });
  if (result.code !== 0) {
    throw new Error(`Restoring the MySQL dump failed: ${result.output.toString().slice(-300)}`);
  }
}

/** Creates (or empties) a database on a MySQL/MariaDB server. */
export async function mysqlCreateDatabase(
  runtime: RuntimeConnection,
  containerId: string,
  engine: ManagedEngine,
  database: string,
  username: string,
  password: string,
): Promise<void> {
  const spec = DATABASE_ENGINES[engine];
  const target = safeMysqlIdentifier(database);
  const result = await execCapture(
    runtime.client,
    containerId,
    [
      spec.client,
      "-u",
      username,
      "-e",
      `DROP DATABASE IF EXISTS \`${target}\`; CREATE DATABASE \`${target}\``,
    ],
    { env: mysqlEnv(password) },
  );
  if (result.code !== 0) {
    throw new Error(
      `The database server refused to create the restore database: ${result.output.toString().slice(-300)}`,
    );
  }
}

/** Drops a MySQL/MariaDB database if it exists. */
export async function mysqlDropDatabase(
  runtime: RuntimeConnection,
  containerId: string,
  engine: ManagedEngine,
  database: string,
  username: string,
  password: string,
): Promise<void> {
  const spec = DATABASE_ENGINES[engine];
  const target = safeMysqlIdentifier(database);
  const result = await execCapture(
    runtime.client,
    containerId,
    [spec.client, "-u", username, "-e", `DROP DATABASE IF EXISTS \`${target}\``],
    { env: mysqlEnv(password) },
  );
  if (result.code !== 0) {
    throw new Error(`The database server refused to drop ${target}.`);
  }
}
