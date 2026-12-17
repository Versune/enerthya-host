/**
 * Five-field cron expressions (minute hour day-of-month month day-of-week).
 * Schedules run in UTC, like the timestamps the panel shows.
 */

type Field = { values: Set<number>; wildcard: boolean };

const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 6],
];

function parseField(text: string, min: number, max: number): Field | null {
  const values = new Set<number>();
  const wildcard = text === "*";
  for (const part of text.split(",")) {
    if (!part) return null;
    const stepParts = part.split("/");
    if (stepParts.length > 2) return null;
    const [base, stepText] = stepParts;
    if (base === undefined) return null;
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d+$/.test(stepText)) return null;
      step = Number(stepText);
      if (step < 1) return null;
    }
    let start: number;
    let end: number;
    if (base === "*") {
      start = min;
      end = max;
    } else if (base.includes("-")) {
      const rangeParts = base.split("-");
      if (rangeParts.length !== 2) return null;
      const [fromText, toText] = rangeParts;
      if (fromText === undefined || toText === undefined) return null;
      if (!/^\d+$/.test(fromText) || !/^\d+$/.test(toText)) return null;
      start = Number(fromText);
      end = Number(toText);
    } else if (/^\d+$/.test(base)) {
      start = Number(base);
      // "5/15" means from 5 to the end of the range.
      end = stepText !== undefined ? max : start;
    } else {
      return null;
    }
    if (start < min || end > max || start > end) return null;
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values.size > 0 ? { values, wildcard } : null;
}

function parseCron(expression: string): Field[] | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const fields: Field[] = [];
  for (let index = 0; index < 5; index += 1) {
    const [min, max] = RANGES[index] as [number, number];
    let text = parts[index] as string;
    // Both 0 and 7 mean Sunday in the day-of-week field.
    if (index === 4) text = text.replace(/\b7\b/g, "0");
    const field = parseField(text, min, max);
    if (!field) return null;
    fields.push(field);
  }
  return fields;
}

/** Whether the string is a five-field cron expression the worker can schedule. */
export function isValidCron(expression: string): boolean {
  return parseCron(expression) !== null;
}

/**
 * The first occurrence strictly after `from`, in UTC, or null when the
 * expression is invalid or never fires within the next five years.
 */
export function nextCronOccurrence(expression: string, from: Date): Date | null {
  const fields = parseCron(expression);
  if (!fields) return null;
  const [minute, hour, day, month, weekday] = fields as [Field, Field, Field, Field, Field];

  const date = new Date(from.getTime());
  date.setUTCSeconds(0, 0);
  date.setUTCMinutes(date.getUTCMinutes() + 1);

  const limit = new Date(from.getTime());
  limit.setUTCFullYear(limit.getUTCFullYear() + 5);
  const limitTime = limit.getTime();

  while (date.getTime() <= limitTime) {
    if (!month.values.has(date.getUTCMonth() + 1)) {
      date.setUTCMonth(date.getUTCMonth() + 1, 1);
      date.setUTCHours(0, 0, 0, 0);
      continue;
    }
    const dom = date.getUTCDate();
    const dow = date.getUTCDay();
    // Vixie cron: when both day fields are restricted, matching either fires.
    const dayMatches =
      !day.wildcard && !weekday.wildcard
        ? day.values.has(dom) || weekday.values.has(dow)
        : day.values.has(dom) && weekday.values.has(dow);
    if (!dayMatches) {
      date.setUTCDate(dom + 1);
      date.setUTCHours(0, 0, 0, 0);
      continue;
    }
    if (!hour.values.has(date.getUTCHours())) {
      date.setUTCHours(date.getUTCHours() + 1, 0, 0, 0);
      continue;
    }
    if (!minute.values.has(date.getUTCMinutes())) {
      date.setUTCMinutes(date.getUTCMinutes() + 1, 0, 0);
      continue;
    }
    return date;
  }
  return null;
}

/**
 * Whether a schedule is due: the first occurrence after it was last enqueued
 * (or created, when it never ran) has already passed.
 */
export function isCronDue(
  expression: string,
  lastEnqueuedAt: Date | null,
  createdAt: Date,
  now: Date,
): boolean {
  const next = nextCronOccurrence(expression, lastEnqueuedAt ?? createdAt);
  return next !== null && next.getTime() <= now.getTime();
}
