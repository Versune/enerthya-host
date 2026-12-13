import { stripVTControlCharacters } from "node:util";

export type LogTail = {
  text: string;
  /** Lines left out at the beginning. */
  omitted: number;
};

/**
 * The end of a log, for something that reads text and pays for its length: no
 * colour codes, at most `lines` lines and at most `chars` characters. Whole
 * lines only, unless the very last one is longer than everything allowed.
 */
export function tailOfLog(
  log: string,
  { lines, chars }: { lines: number; chars: number },
): LogTail {
  const all = stripVTControlCharacters(log).replace(/\n+$/, "").split("\n");
  const kept: string[] = [];
  let size = 0;
  for (let at = all.length - 1; at >= 0 && kept.length < lines; at -= 1) {
    const line = all[at] as string;
    if (size + line.length > chars) {
      if (kept.length === 0) kept.unshift(line.slice(-chars));
      break;
    }
    kept.unshift(line);
    size += line.length + 1;
  }
  return { text: kept.join("\n"), omitted: all.length - kept.length };
}
