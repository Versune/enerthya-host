import type { TableRows } from "@enerthya/core/backup-note";
import { execCapture, type RuntimeConnection } from "@enerthya/core/runtime";

const READY_TIMEOUT_MS = 90_000;

/** Identifiers that reach a shell script or Mongo namespace; anything else is refused. */
export function safeMongoIdentifier(name: string): string {
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`Invalid MongoDB database name: ${name}`);
  return name;
}

function mongoUri(database: string, username: string, password: string): string {
  return `mongodb://${encodeURIComponent(username)}:${encodeURIComponent(password)}@127.0.0.1:27017/${encodeURIComponent(safeMongoIdentifier(database))}?authSource=admin`;
}

const MONGO_QUIET =
  'mongosh --quiet "$1" --eval "$2" 2>/tmp/mongo.err; code=$?; if [ "$code" -ne 0 ]; then cat /tmp/mongo.err; fi; exit "$code"';

export async function waitForMongo(
  runtime: RuntimeConnection,
  containerId: string,
  username: string,
  password: string,
): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const result = await execCapture(runtime.client, containerId, [
      "sh",
      "-c",
      MONGO_QUIET,
      "sh",
      mongoUri("admin", username, password),
      "db.runCommand({ping:1}).ok",
    ]).catch(() => ({ code: 1, output: Buffer.alloc(0) }));
    if (result.code === 0 && result.output.toString().includes("1")) return;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("MongoDB did not accept connections within 90s.");
}

/** Counts documents of every collection of one database, sorted by name. */
export async function mongoCollectionCounts(
  runtime: RuntimeConnection,
  containerId: string,
  database: string,
  username: string,
  password: string,
): Promise<TableRows[]> {
  const result = await execCapture(runtime.client, containerId, [
    "sh",
    "-c",
    MONGO_QUIET,
    "sh",
    mongoUri(database, username, password),
    "JSON.stringify(db.getCollectionNames().sort().map(function(n){return [n, db.getCollection(n).countDocuments()]}))",
  ]);
  if (result.code !== 0) {
    throw new Error(`Listing MongoDB collections failed: ${result.output.toString().slice(-300)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.output.toString().trim());
  } catch {
    throw new Error("MongoDB did not return JSON for its collections.");
  }
  if (!Array.isArray(parsed)) throw new Error("MongoDB did not return a collection list.");
  const rows: TableRows[] = [];
  for (const entry of parsed) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
    rows.push({ table: entry[0], rows: Number(entry[1] ?? 0) });
  }
  return rows;
}

const MONGO_DUMP =
  'mongodump --username "$1" --password "$2" --authenticationDatabase admin --db "$3" --archive=- --gzip --quiet 2>/tmp/mongodump.err; code=$?; if [ "$code" -ne 0 ]; then cat /tmp/mongodump.err; fi; exit "$code"';

/** Dumps one database as a gzip archive written to stdout. */
export async function mongoDumpArchive(
  runtime: RuntimeConnection,
  containerId: string,
  database: string,
  username: string,
  password: string,
): Promise<Buffer> {
  const result = await execCapture(
    runtime.client,
    containerId,
    ["sh", "-c", MONGO_DUMP, "sh", username, password, safeMongoIdentifier(database)],
    { maxBytes: 512 * 1024 * 1024 },
  );
  if (result.code !== 0 || result.output.length === 0) {
    throw new Error(`mongodump failed: ${result.output.toString().slice(-300)}`);
  }
  return result.output;
}

const MONGO_RESTORE =
  'if [ -n "$5" ]; then mongorestore --username "$1" --password "$2" --authenticationDatabase admin --archive="$3" --gzip --quiet --nsInclude="$4.*" --nsFrom="$4.*" --nsTo="$5.*" 2>/tmp/mongorestore.err; else mongorestore --username "$1" --password "$2" --authenticationDatabase admin --archive="$3" --gzip --quiet --nsInclude="$4.*" 2>/tmp/mongorestore.err; fi; code=$?; if [ "$code" -ne 0 ]; then cat /tmp/mongorestore.err; fi; exit "$code"';

/** Restores an archive either under its original database or renamed to `toDb`. */
export async function mongoRestoreArchive(
  runtime: RuntimeConnection,
  containerId: string,
  input: {
    archivePath: string;
    fromDb: string;
    toDb?: string;
    username: string;
    password: string;
  },
): Promise<void> {
  const result = await execCapture(runtime.client, containerId, [
    "sh",
    "-c",
    MONGO_RESTORE,
    "sh",
    input.username,
    input.password,
    input.archivePath,
    safeMongoIdentifier(input.fromDb),
    input.toDb ? safeMongoIdentifier(input.toDb) : "",
  ]);
  if (result.code !== 0) {
    throw new Error(`mongorestore failed: ${result.output.toString().slice(-300)}`);
  }
}

export async function mongoDropDatabase(
  runtime: RuntimeConnection,
  containerId: string,
  database: string,
  username: string,
  password: string,
): Promise<void> {
  const result = await execCapture(runtime.client, containerId, [
    "sh",
    "-c",
    MONGO_QUIET,
    "sh",
    mongoUri(database, username, password),
    "db.dropDatabase()",
  ]);
  if (result.code !== 0) {
    throw new Error(
      `Dropping MongoDB database ${database} failed: ${result.output.toString().slice(-300)}`,
    );
  }
}
