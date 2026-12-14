import { createHash } from "node:crypto";

/** How long a copy of the panel may age before another one is made. */
export const PANEL_BACKUP_INTERVAL_MS = 24 * 3_600_000;
/** A failed copy is tried again sooner than the next regular one. */
export const PANEL_BACKUP_RETRY_MS = 3_600_000;
export const PANEL_BACKUPS_KEPT = 14;

/**
 * Tables whose rows stay out of the copy: a session row signs its owner in, and
 * a verification row resets an account. After a restore everyone signs in again.
 * Measurements stay out too: they are most of the rows, and they describe a
 * machine the copy may not return to.
 */
export const PANEL_BACKUP_EXCLUDED = [
  "session",
  "verification",
  "application_metric",
  "host_metric",
] as const;

/**
 * Eight characters that tell which ENCRYPTION_KEY a copy needs. The key itself
 * is random, so its hash gives nothing away. `install.sh` computes the same
 * value before it accepts a restore: keep the two in step.
 */
export function encryptionKeyFingerprint(key: string): string {
  return createHash("sha256").update(`enerthya-key:${key}`).digest("hex").slice(0, 8);
}

export function panelBackupFileName(createdAt: Date, fingerprint: string): string {
  const stamp = createdAt.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  return `enerthya-panel-${stamp}-key-${fingerprint}.dump`;
}

export type PanelBackupState = {
  status: "scheduled" | "running" | "succeeded" | "failed";
  createdAt: Date;
};

/** Whether it is time for a regular copy, given the newest one. */
export function isPanelBackupDue(newest: PanelBackupState | null, now: Date): boolean {
  if (!newest) return true;
  if (newest.status === "scheduled" || newest.status === "running") return false;
  const wait = newest.status === "succeeded" ? PANEL_BACKUP_INTERVAL_MS : PANEL_BACKUP_RETRY_MS;
  return now.getTime() - newest.createdAt.getTime() >= wait;
}
