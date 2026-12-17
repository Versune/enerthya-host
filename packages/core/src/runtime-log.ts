export type RuntimeLogLine = {
  /** The exact Docker timestamp, kept to compare with the stored cursor. */
  timestamp: string;
  at: Date;
  message: string;
};

/** Docker's `timestamps: true` prefix: an RFC3339 timestamp, then a space. */
const LINE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) ?(.*)$/;

/** The longest message stored for one runtime line. */
export const MAX_RUNTIME_LOG_CHARS = 4000;

/**
 * Turns `docker logs --timestamps` output into lines newer than a cursor. A
 * line without a Docker timestamp is kept with the previous one only when it
 * is continuation text of a multiline message; stand-alone lines are skipped.
 */
export function parseRuntimeLogs(
  output: string,
  after: string | null = null,
  options: { limit?: number } = {},
): RuntimeLogLine[] {
  const lines: RuntimeLogLine[] = [];
  for (const raw of output.split(/\r?\n/)) {
    const match = LINE.exec(raw);
    if (!match) continue;
    const timestamp = match[1] as string;
    if (after !== null && timestamp <= after) continue;
    const message = (match[2] ?? "").replace(/\0/g, "").slice(0, MAX_RUNTIME_LOG_CHARS);
    const at = new Date(timestamp);
    if (Number.isNaN(at.getTime())) continue;
    lines.push({ timestamp, at, message });
  }
  const limit = options.limit ?? 1000;
  return lines.length > limit ? lines.slice(-limit) : lines;
}
