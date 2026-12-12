/**
 * The note stored on a successful backup after the restore check, and the
 * comparison that has to pass before it is written. A dump that was written is
 * not a backup; one that came back row for row is.
 */

export type TableRows = { table: string; rows: number };

/** "12 tables, 4,812 rows matched" — the receipt for a restore that proved itself. */
export function describeVerifiedRestore(tables: TableRows[]): string {
  const rows = tables.reduce((sum, entry) => sum + entry.rows, 0);
  const tableWord = tables.length === 1 ? "table" : "tables";
  const rowWord = rows === 1 ? "row" : "rows";
  return `${tables.length} ${tableWord}, ${rows.toLocaleString("en-US")} ${rowWord} matched`;
}

/**
 * Null when the restored copy carries the same tables with the same counts.
 * Otherwise the first difference, spelled out — an empty copy with the right
 * number of tables is exactly what a table count alone cannot see.
 */
export function compareTableRows(source: TableRows[], restored: TableRows[]): string | null {
  const remaining = new Map(restored.map((entry) => [entry.table, entry.rows]));

  for (const { table, rows } of source) {
    const got = remaining.get(table);
    if (got === undefined) return `the table "${table}" is missing from the restored copy`;
    if (got !== rows) {
      return `the table "${table}" has ${rows} rows in the source and ${got} in the restored copy`;
    }
    remaining.delete(table);
  }

  if (remaining.size > 0) {
    const names = [...remaining.keys()].sort().slice(0, 3).join(", ");
    return `the restored copy has ${remaining.size} table(s) the source does not: ${names}`;
  }

  return null;
}

/**
 * The note stored on a successful backup after the restore check. It records
 * the checksum beside the table count, so "1 table restored" does not read as
 * a plural mistake in the panel.
 */
export function describeRestoredTables(count: number): string {
  return `${count} ${count === 1 ? "table" : "tables"} restored`;
}

/**
 * The database a restore check creates beside the managed one. Derived from the
 * backup id, so restoring the same dump twice reuses the target instead of
 * stacking copies — and the operator can name it from the panel.
 */
export function restoreDatabaseName(backupId: string): string {
  const slug = backupId
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 8);
  return `restore_${slug}`;
}
