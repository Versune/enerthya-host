import { z } from "zod";

/** The release manifest the installer already reads. */
export const VERSIONS_URL = "https://cdn.enerthya.website/versions.json";

export type PanelUpdate = {
  current: string;
  latest: string;
};

const MAX_BYTES = 8_192;
/** A successful answer is kept for six hours; a failure is retried sooner. */
const SUCCESS_TTL_MS = 6 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 10 * 60 * 1000;
const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)$/;
const versionsSchema = z.object({
  "enerthya-host": z.object({ version: z.string() }),
});

let cached: { checkedAt: number; latest: string | null } | null = null;

/** The version as x.y.z, or null when the value is not a release tag. */
export function normalizeVersion(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const match = VERSION_PATTERN.exec(raw.trim());
  if (!match) return null;
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`;
}

function versionParts(version: string): [number, number, number] | null {
  const normalized = normalizeVersion(version);
  if (!normalized) return null;
  const [major, minor, patch] = normalized.split(".").map(Number);
  return [major, minor, patch];
}

/** True only when candidate is a strictly newer release than current. */
export function isNewerVersion(candidate: string, current: string): boolean {
  const next = versionParts(candidate);
  const now = versionParts(current);
  if (!next || !now) return false;
  for (let index = 0; index < 3; index++) {
    if (next[index] !== now[index]) return next[index] > now[index];
  }
  return false;
}

/** Reads the latest released panel version from the CDN, or null when unavailable. */
export async function fetchLatestVersion(fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const response = await fetchImpl(VERSIONS_URL, {
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (text.length > MAX_BYTES) return null;
    const parsed = versionsSchema.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    return normalizeVersion(parsed.data["enerthya-host"].version);
  } catch {
    return null;
  }
}

/** Clears the in-process cache; tests use it between cases. */
export function resetPanelUpdateCache(): void {
  cached = null;
}

/**
 * Returns the update to show to the install owner when the running panel
 * (ENERTHYA_VERSION) is older than the latest release. A development run or an
 * install without the variable checks nothing, and an offline panel quietly
 * sees no notice.
 */
export async function checkPanelUpdate(
  options: { current?: string; fetchImpl?: typeof fetch; now?: number } = {},
): Promise<PanelUpdate | null> {
  const current = normalizeVersion(options.current ?? process.env.ENERTHYA_VERSION);
  if (!current) return null;
  const now = options.now ?? Date.now();
  const ttl = cached?.latest ? SUCCESS_TTL_MS : FAILURE_TTL_MS;
  if (!cached || now - cached.checkedAt >= ttl) {
    cached = { checkedAt: now, latest: await fetchLatestVersion(options.fetchImpl) };
  }
  if (!cached.latest || !isNewerVersion(cached.latest, current)) return null;
  return { current, latest: cached.latest };
}
