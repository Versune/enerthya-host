const BASE = "http://panel.invalid";

/**
 * Only a path on this panel is accepted after sign-in: an absolute URL, a
 * protocol-relative `//host` path, a backslash or a line break could send the
 * browser somewhere else.
 */
export function safeNextPath(raw: string | string[] | undefined): string {
  if (typeof raw !== "string") return "/";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  if (raw.includes("\\") || raw.includes("\r") || raw.includes("\n")) return "/";
  try {
    const parsed = new URL(raw, BASE);
    if (parsed.origin !== BASE) return "/";
  } catch {
    return "/";
  }
  return raw;
}
