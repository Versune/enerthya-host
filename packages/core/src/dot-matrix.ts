/** The 5×7 digits of a dot-matrix display, one string per row. */
const DIGITS: Record<string, string[]> = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
};

const COLUMNS = 5;
const ROWS = 7;
const GAP = 2;

export type DotMatrix = { width: number; height: number; lit: string; unlit: string };

/**
 * A number as a machine's display shows it: the dots that are on and the ones
 * that are off, as two SVG paths. Each dot is a line of no length, which a round
 * line cap turns into a circle; the stroke width decides how large it is.
 */
export function dotMatrix(digits: string): DotMatrix {
  let lit = "";
  let unlit = "";
  [...digits].forEach((digit, index) => {
    const rows = DIGITS[digit];
    if (!rows) throw new Error(`The display has no "${digit}".`);
    const left = index * (COLUMNS + GAP);
    rows.forEach((row, y) => {
      [...row].forEach((dot, x) => {
        const move = `M${left + x} ${y}h0`;
        if (dot === "1") lit += move;
        else unlit += move;
      });
    });
  });
  return { width: digits.length * (COLUMNS + GAP) - GAP, height: ROWS, lit, unlit };
}
