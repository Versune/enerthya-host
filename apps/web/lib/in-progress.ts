const DEPLOYMENT_IN_PROGRESS = new Set(["queued", "building", "deploying", "healthcheck"]);
const BACKUP_IN_PROGRESS = new Set(["scheduled", "running"]);
const RESTORE_IN_PROGRESS = new Set(["queued", "running", "dropping"]);

/** Whether the worker has yet to settle this deployment. */
export function deploymentInProgress(status: string): boolean {
  return DEPLOYMENT_IN_PROGRESS.has(status);
}

/** Whether the worker is still taking this backup, or restoring or dropping a copy of it. */
export function backupInProgress(backup: {
  status: string;
  restoreState?: string | null;
}): boolean {
  return (
    BACKUP_IN_PROGRESS.has(backup.status) || RESTORE_IN_PROGRESS.has(backup.restoreState ?? "")
  );
}
