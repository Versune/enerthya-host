/** "a", "a and b", "a, b and 3 more": names in a sentence, without a wall of them. */
export function listNames(names: string[], shown = 3): string {
  const visible = names.length > shown + 1 ? names.slice(0, shown) : names;
  const rest = names.length - visible.length;
  const parts = rest > 0 ? [...visible, `${rest} more`] : visible;
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
