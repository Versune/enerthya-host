import type { TableRows } from "@enerthya/core/backup-note";
import { openExecSession, type RuntimeConnection } from "@enerthya/core/runtime";

/**
 * Rows per table, in one round trip. A table count alone cannot see an empty
 * copy that kept the schema; comparing the rows can. The `query_to_xml` trick
 * runs one `count(*)` per table inside a single statement.
 */
export const TABLE_ROWS_QUERY = [
  "select table_name,",
  "(xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint as rows",
  "from information_schema.tables",
  "where table_schema = 'public' and table_type = 'BASE TABLE'",
  "order by table_name",
].join(" ");

/** Reads what `psql -tA -F '\t'` printed for the query above. */
export function parseTableRows(output: string): TableRows[] {
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [table, rows] = line.split("\t");
      return { table: table ?? line, rows: Number.parseInt(rows ?? "0", 10) || 0 };
    });
}

export type DatabaseSnapshot = {
  /** What `pg_dump --snapshot` takes to see exactly the rows counted here. */
  id: string;
  rows: TableRows[];
};

const READY = "enerthya-snapshot-ready";

/**
 * Runs `work` while the database is held at one instant.
 *
 * A database in use changes between the dump and the count, and then a perfect
 * copy looks like a broken one. The counts and the dump have to see the same
 * rows, so the counting transaction exports its snapshot and stays open until
 * the dump has used it. Writers are not blocked.
 */
export async function withDatabaseSnapshot<T>(
  client: RuntimeConnection["client"],
  containerId: string,
  { user, database }: { user: string; database: string },
  work: (snapshot: DatabaseSnapshot) => Promise<T>,
): Promise<T> {
  const session = await openExecSession(client, containerId, [
    ...["psql", "-X", "-q", "-tA", "-F", "\t", "-v", "ON_ERROR_STOP=1"],
    ...["-U", user, "-d", database],
  ]);
  try {
    const output = await session.ask(
      [
        // A server that ends idle transactions would end this one mid-dump.
        "set idle_in_transaction_session_timeout = 0;",
        "begin isolation level repeatable read read only;",
        "select pg_export_snapshot();",
        `${TABLE_ROWS_QUERY};`,
        `select '${READY}';`,
        "",
      ].join("\n"),
      READY,
    );
    const [first = "", ...counts] = output.split("\n");
    const id = first.trim();
    if (!/^[0-9A-F]+(-[0-9A-F]+)+$/i.test(id)) {
      throw new Error(`The database did not export a snapshot: ${first.slice(0, 200)}`);
    }
    return await work({ id, rows: parseTableRows(counts.join("\n")) });
  } finally {
    // Ending the input ends psql, and with it the transaction.
    session.close();
  }
}
