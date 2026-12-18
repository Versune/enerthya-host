import { ArrowLeft, HardDriveDownload } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { RestoreAction } from "@/components/databases/RestoreAction";
import { PageHeader } from "@/components/shell/PageHeader";
import { RefreshWhileWaiting } from "@/components/shell/RefreshWhileWaiting";
import { currentOrganization } from "@/lib/current-org";
import { getDatabaseBackupHistory } from "@/lib/databases";
import { backupInProgress } from "@/lib/in-progress";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Backup history — Enerthya Host",
};

const PAGE_SIZE = 20;
const pageNumber = z.coerce
  .number()
  .int()
  .min(1)
  .max(Math.floor(Number.MAX_SAFE_INTEGER / PAGE_SIZE))
  .catch(1);

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
const destinations = { local: "Local storage", s3: "S3", r2: "R2", minio: "MinIO" };

export default async function BackupHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const [{ id }, { page }] = await Promise.all([params, searchParams]);
  const currentPage = pageNumber.parse(typeof page === "string" ? page : undefined);
  const history = await getDatabaseBackupHistory(
    context.organization.id,
    id,
    PAGE_SIZE,
    (currentPage - 1) * PAGE_SIZE,
  );
  if (!history) notFound();

  const path = `/databases/${id}/backups`;
  if (history.backups.length === 0 && currentPage > 1) redirect(path);

  return (
    <>
      <RefreshWhileWaiting waiting={history.backups.some(backupInProgress)} forMinutes={60} />
      <PageHeader
        label="Backup history"
        title={history.database.name}
        icon={<HardDriveDownload size={22} strokeWidth={1.75} aria-hidden />}
      >
        Each verified backup was restored in an isolated instance of the same engine.
      </PageHeader>

      <p className="page__back">
        <Link href="/databases">
          <ArrowLeft size={14} strokeWidth={1.75} aria-hidden />
          All databases
        </Link>
      </p>

      {history.backups.length === 0 ? (
        <div className="empty">
          <HardDriveDownload size={28} strokeWidth={1.5} aria-hidden />
          <strong className="label">No backups yet</strong>
          <p>Backups will appear here when they are queued.</p>
        </div>
      ) : (
        <ul className="projects" aria-label="Backup records">
          {history.backups.map((backup) => (
            <li className="project" key={backup.id}>
              <div className="project__id">
                <time className="project__name" dateTime={backup.createdAt.toISOString()}>
                  {dateTime.format(backup.createdAt)} UTC
                </time>
                {backup.status === "succeeded" ? (
                  <span className="deployment__meta">{destinations[backup.destination]}</span>
                ) : null}
                {backup.verifiedAt ? (
                  <span className="deployment__meta">
                    Restore verified{" "}
                    <time dateTime={backup.verifiedAt.toISOString()}>
                      {dateTime.format(backup.verifiedAt)} UTC
                    </time>
                  </span>
                ) : null}
                {backup.error ? (
                  <span className="deployment__meta backup-history__note">{backup.error}</span>
                ) : null}
                {backup.restoreState ? (
                  <span className="deployment__meta backup-history__note">
                    {backup.restoreState === "succeeded"
                      ? `Restored as ${backup.restoredDatabase}`
                      : `Restore ${backup.restoreState}`}
                    {backup.restoreNote ? ` · ${backup.restoreNote}` : null}
                  </span>
                ) : null}
              </div>
              {backup.status === "succeeded" ? <RestoreAction backupId={backup.id} /> : null}
              {backup.restoreState === "succeeded" ? (
                <RestoreAction backupId={backup.id} mode="drop" />
              ) : null}
              <span
                className={`env-chip backup-history__status${
                  backup.status === "failed"
                    ? " env-chip--failed"
                    : backup.status === "succeeded" && backup.verifiedAt
                      ? " env-chip--verified"
                      : ""
                }`}
              >
                {backup.status === "succeeded" && backup.verifiedAt ? "verified" : backup.status}
              </span>
            </li>
          ))}
        </ul>
      )}

      {currentPage > 1 || history.hasOlder ? (
        <nav className="backup-history__nav" aria-label="Backup history pages">
          {currentPage > 1 ? (
            <Link
              className="btn btn--quiet"
              href={currentPage === 2 ? path : `${path}?page=${currentPage - 1}`}
            >
              Newer backups
            </Link>
          ) : null}
          {history.hasOlder ? (
            <Link className="btn btn--quiet" href={`${path}?page=${currentPage + 1}`}>
              Older backups
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
