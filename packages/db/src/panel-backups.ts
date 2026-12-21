import { and, asc, desc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import type { Database } from "./client";
import { panelBackups } from "./schema";

export type PanelBackup = typeof panelBackups.$inferSelect;

export async function selectPanelBackups(db: Database, limit: number): Promise<PanelBackup[]> {
  return db.select().from(panelBackups).orderBy(desc(panelBackups.createdAt)).limit(limit);
}

export async function selectPanelBackup(db: Database, id: string): Promise<PanelBackup | null> {
  const [row] = await db.select().from(panelBackups).where(eq(panelBackups.id, id)).limit(1);
  return row ?? null;
}

/** The request that has waited longest; the worker takes one at a time. */
export async function selectScheduledPanelBackup(db: Database): Promise<PanelBackup | null> {
  const [row] = await db
    .select()
    .from(panelBackups)
    .where(eq(panelBackups.status, "scheduled"))
    .orderBy(asc(panelBackups.createdAt))
    .limit(1);
  return row ?? null;
}

/** Records a request unless one is already waiting or running. */
export async function requestPanelBackup(db: Database, id: string): Promise<boolean> {
  const open = await db
    .select({ id: panelBackups.id })
    .from(panelBackups)
    .where(inArray(panelBackups.status, ["scheduled", "running"]))
    .limit(1);
  if (open.length > 0) return false;
  await db.insert(panelBackups).values({ id });
  return true;
}

/** Moves a request to `running`; false when another worker already has it. */
export async function claimPanelBackup(
  db: Database,
  id: string,
  values: { keyFingerprint: string; version: string | null },
): Promise<boolean> {
  const rows = await db
    .update(panelBackups)
    .set({ ...values, status: "running", startedAt: new Date() })
    .where(and(eq(panelBackups.id, id), eq(panelBackups.status, "scheduled")))
    .returning({ id: panelBackups.id });
  return rows.length > 0;
}

export async function finishPanelBackup(
  db: Database,
  id: string,
  values: Partial<typeof panelBackups.$inferInsert> & { status: "succeeded" | "failed" },
): Promise<void> {
  await db
    .update(panelBackups)
    .set({ ...values, finishedAt: new Date() })
    .where(eq(panelBackups.id, id));
}

/** A worker that died mid-copy leaves a row nobody will finish. */
export async function failInterruptedPanelBackups(
  db: Database,
  before: Date,
): Promise<{ id: string }[]> {
  return db
    .update(panelBackups)
    .set({
      status: "failed",
      finishedAt: new Date(),
      error: "Interrupted before the backup finished.",
    })
    .where(and(eq(panelBackups.status, "running"), lt(panelBackups.startedAt, before)))
    .returning({ id: panelBackups.id });
}

/** Successful copies beyond the newest `keep`, and failures older than `before`. */
export async function selectExpiredPanelBackups(
  db: Database,
  keep: number,
  before: Date,
): Promise<PanelBackup[]> {
  const succeeded = await db
    .select()
    .from(panelBackups)
    .where(eq(panelBackups.status, "succeeded"))
    .orderBy(desc(panelBackups.createdAt))
    .offset(keep);
  const failed = await db
    .select()
    .from(panelBackups)
    .where(and(eq(panelBackups.status, "failed"), lt(panelBackups.createdAt, before)));
  return [...succeeded, ...failed];
}

export async function deletePanelBackup(db: Database, id: string): Promise<void> {
  await db.delete(panelBackups).where(eq(panelBackups.id, id));
}

/**
 * The oldest verified off-site copy that has not passed a cross-host drill.
 * Copies that were made before the counts were recorded stay out of rotation:
 * there is nothing to compare against, and a restore is already proven when
 * the copy was taken.
 */
export async function selectPanelBackupNeedingDrill(db: Database): Promise<PanelBackup | null> {
  const [row] = await db
    .select()
    .from(panelBackups)
    .where(
      and(
        eq(panelBackups.status, "succeeded"),
        eq(panelBackups.destination, "s3"),
        isNotNull(panelBackups.tableCounts),
        isNull(panelBackups.drilledAt),
      ),
    )
    .orderBy(asc(panelBackups.createdAt))
    .limit(1);
  return row ?? null;
}

/** Claims one off-site drill; only one worker may restore a copy at a time. */
export async function claimPanelBackupDrill(db: Database, id: string): Promise<boolean> {
  const rows = await db
    .update(panelBackups)
    .set({ drillState: "running", drillNote: "Running…", drilledAt: new Date() })
    .where(
      and(
        eq(panelBackups.id, id),
        eq(panelBackups.status, "succeeded"),
        eq(panelBackups.destination, "s3"),
        isNull(panelBackups.drillState),
      ),
    )
    .returning({ id: panelBackups.id });
  return rows.length > 0;
}

export async function finishPanelBackupDrill(
  db: Database,
  id: string,
  values: { drillState: "succeeded" | "failed"; drillNote: string },
): Promise<void> {
  await db
    .update(panelBackups)
    .set({ ...values, drilledAt: new Date() })
    .where(eq(panelBackups.id, id));
}
