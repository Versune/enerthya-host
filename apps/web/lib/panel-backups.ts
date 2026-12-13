import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { encryptionKeyFingerprint, panelBackupFileName } from "@enerthya/core/panel-backup";
import {
  getDb,
  isInstallOwner,
  notifyChannel,
  type PanelBackup,
  requestPanelBackup,
  selectPanelBackup,
  selectPanelBackups,
} from "@enerthya/db";
import { headers } from "next/headers";
import { getAuth } from "@/lib/auth";

/**
 * Who may see and take the copies. They hold every organization of the
 * install, so an organization's role is not enough.
 */
export async function panelBackupAccess(): Promise<"anonymous" | "forbidden" | "owner"> {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return "anonymous";
  return (await isInstallOwner(getDb(), session.user.id)) ? "owner" : "forbidden";
}

export function listPanelBackups(): Promise<PanelBackup[]> {
  return selectPanelBackups(getDb(), 30);
}

/** The fingerprint of the key this install runs with, to compare with a copy's. */
export function currentKeyFingerprint(): string {
  return encryptionKeyFingerprint(process.env.ENCRYPTION_KEY ?? "");
}

/** Asks the worker for a copy now. False when one is already on its way. */
export async function askForPanelBackup(): Promise<boolean> {
  const db = getDb();
  const asked = await requestPanelBackup(db, randomUUID());
  if (asked) await notifyChannel(db, "panel_backup", "").catch(() => undefined);
  return asked;
}

/** Opens a copy kept on this server. Null when it is elsewhere, or gone. */
export async function openPanelBackup(
  id: string,
): Promise<{ stream: ReturnType<typeof createReadStream>; size: number; fileName: string } | null> {
  const directory = process.env.ENERTHYA_PANEL_BACKUP_DIR;
  const backup = await selectPanelBackup(getDb(), id);
  if (!directory || backup?.status !== "succeeded" || backup.destination !== "local") return null;
  // The path is built from the row's own id, so a request cannot name a file.
  const path = join(directory, `${backup.id}.dump`);
  const file = await stat(path).catch(() => null);
  if (!file?.isFile()) return null;
  return {
    stream: createReadStream(path),
    size: file.size,
    fileName: panelBackupFileName(backup.createdAt, backup.keyFingerprint ?? "unknown"),
  };
}
