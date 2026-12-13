/**
 * pg_notify refuses a payload of 8000 bytes or more. What is left of that after
 * this text is for the ids around it.
 */
export const MAX_NOTIFY_TEXT_BYTES = 7000;

/**
 * Cuts text into pieces that each fit one notification, measured the way they
 * travel: as JSON, where one control character takes six bytes. A character is
 * never cut in half.
 */
export function splitForNotify(text: string, maxBytes = MAX_NOTIFY_TEXT_BYTES): string[] {
  const pieces: string[] = [];
  let piece = "";
  let size = 0;
  for (const character of text) {
    const bytes = Buffer.byteLength(JSON.stringify(character)) - 2;
    if (size + bytes > maxBytes) {
      pieces.push(piece);
      piece = "";
      size = 0;
    }
    piece += character;
    size += bytes;
  }
  if (piece) pieces.push(piece);
  return pieces;
}
