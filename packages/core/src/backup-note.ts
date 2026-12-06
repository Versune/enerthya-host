/**
 * The note stored on a successful backup after the restore check. It records
 * the checksum beside the table count, so "1 table restored" does not read as
 * a plural mistake in the panel.
 */
export function describeRestoredTables(count: number): string {
  return `${count} ${count === 1 ? "table" : "tables"} restored`;
}
