import { ArrowLeft, HardDriveDownload } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ApplicationDrillAction } from "@/components/applications/ApplicationDrillAction";
import { ApplicationRestoreAction } from "@/components/applications/ApplicationRestoreAction";
import { PageHeader } from "@/components/shell/PageHeader";
import { RefreshWhileWaiting } from "@/components/shell/RefreshWhileWaiting";
import { getApplicationBackupHistory } from "@/lib/application-backups";
import { currentOrganization } from "@/lib/current-org";
import { backupInProgress } from "@/lib/in-progress";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Data backups — Enerthya Host",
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

export default async function ApplicationBackupsPage({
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
  const history = await getApplicationBackupHistory(
    context.organization.id,
    id,
    PAGE_SIZE,
    (currentPage - 1) * PAGE_SIZE,
  );
  if (!history) notFound();

  const path = `/applications/${id}/backups`;
  if (history.backups.length === 0 && currentPage > 1) redirect(path);

  return (
    <>
      <RefreshWhileWaiting waiting={history.backups.some(backupInProgress)} forMinutes={60} />
      <PageHeader
        label="Data backups"
        title={history.application.name}
        icon={<HardDriveDownload size={22} strokeWidth={1.75} aria-hidden />}
      >
        Backups are verified when they finish. A drill restores a finished backup into throwaway
        volumes and compares every folder, without touching the application.
      </PageHeader>

      <p className="page__back">
        <Link href={`/applications/${id}`}>
          <ArrowLeft size={14} strokeWidth={1.75} aria-hidden />
          {history.application.name}
        </Link>
      </p>

      {history.backups.length === 0 ? (
        <div className="empty">
          <HardDriveDownload size={28} strokeWidth={1.5} aria-hidden />
          <strong className="label">No backups yet</strong>
          <p>
            Backups of the application&apos;s data folders will appear here when they are queued.
          </p>
        </div>
      ) : (
        <ul className="projects" aria-label="Data backup records">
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
                      ? "Data restored"
                      : `Restore ${backup.restoreState}`}
                    {backup.restoreNote ? ` · ${backup.restoreNote}` : null}
                  </span>
                ) : null}
                {backup.drillState ? (
                  <span className="deployment__meta backup-history__note">
                    {backup.drillState === "succeeded"
                      ? "Drill succeeded"
                      : backup.drillState === "failed"
                        ? "Drill failed"
                        : `Drill ${backup.drillState}`}
                    {backup.drillNote ? ` · ${backup.drillNote}` : ""}
                    {backup.drilledAt ? ` · ${dateTime.format(backup.drilledAt)} UTC` : ""}
                  </span>
                ) : null}
              </div>
              {backup.status === "succeeded" ? (
                <div className="project__actions">
                  <ApplicationDrillAction
                    backupId={backup.id}
                    disabled={backup.drillState === "queued" || backup.drillState === "running"}
                    label={
                      backup.drillState === "queued"
                        ? "Drill queued"
                        : backup.drillState === "running"
                          ? "Drill running"
                          : "Drill backup"
                    }
                  />
                  <ApplicationRestoreAction backupId={backup.id} />
                </div>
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
        <nav className="backup-history__nav" aria-label="Data backup history pages">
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
