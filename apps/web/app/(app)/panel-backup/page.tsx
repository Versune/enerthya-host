import type { PanelBackup } from "@enerthya/db";
import { Download, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BackUpNow } from "@/components/panel-backup/BackUpNow";
import { PageHeader } from "@/components/shell/PageHeader";
import { currentKeyFingerprint, listPanelBackups, panelBackupAccess } from "@/lib/panel-backups";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Panel backup — Enerthya Host",
};

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function size(bytes: number | null): string {
  if (bytes === null) return "";
  return bytes < 1024 ** 2
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

const CHIPS: Record<PanelBackup["status"], { label: string; className: string }> = {
  scheduled: { label: "waiting for the worker", className: "env-chip" },
  running: { label: "backing up", className: "env-chip" },
  succeeded: { label: "verified", className: "env-chip env-chip--verified" },
  failed: { label: "failed", className: "env-chip env-chip--failed" },
};

export default async function PanelBackupPage() {
  const access = await panelBackupAccess();
  if (access === "anonymous") redirect("/sign-in");
  if (access === "forbidden") notFound();

  const backups = await listPanelBackups();
  const fingerprint = currentKeyFingerprint();
  const inProgress = backups.some(
    (backup) => backup.status === "scheduled" || backup.status === "running",
  );
  const onlyHere = backups.some(
    (backup) => backup.status === "succeeded" && backup.destination === "local",
  );

  return (
    <>
      <PageHeader
        label="Panel backup"
        title="This install's own data"
        icon={<ShieldCheck size={22} strokeWidth={1.75} aria-hidden />}
      >
        Accounts, projects, settings and encrypted secrets, copied every day. Each copy is restored
        into a throwaway server and compared table by table before it counts. A copy kept in a
        bucket is restored again later, out of the bucket, on its own schedule: that proves the copy
        in storage is the database it was made from. It does not contain the data of your
        applications or of the databases you created.
      </PageHeader>

      <section className="page__section">
        <h2 className="section-head__title">Keep the key somewhere else</h2>
        <div className="page__card panel-backup__key">
          <p>
            The secrets in a copy open only with this install's <code>ENCRYPTION_KEY</code>. It is
            in the <code>.env</code> file of the install, and never in the backup. Store it in a
            password manager: if this server is lost and the key with it, no copy can bring the
            secrets back.
          </p>
          <p className="deployment__meta">
            The key in use has the fingerprint <code>{fingerprint}</code>. Each copy shows the one
            it needs.
          </p>
        </div>
      </section>

      <section className="page__section">
        <h2 className="section-head__title">Copies</h2>
        {onlyHere ? (
          <p className="page__lede">
            These copies are on this server. They help after a mistake, not after losing the
            machine: download one now and then, or set the <code>ENERTHYA_S3_*</code> values in{" "}
            <code>.env</code> to send every copy to a bucket.
          </p>
        ) : null}
        <BackUpNow inProgress={inProgress} />
        {backups.length === 0 ? (
          <div className="empty">
            <strong>No copy yet</strong>
            <p>
              The worker makes the first one when it starts. An install without the worker has none.
            </p>
          </div>
        ) : (
          <ul className="projects" aria-label="Panel backups">
            {backups.map((backup) => (
              <li className="project" key={backup.id}>
                <div className="project__id">
                  <time className="project__name" dateTime={backup.createdAt.toISOString()}>
                    {dateTime.format(backup.createdAt)} UTC
                  </time>
                  {backup.status === "succeeded" ? (
                    <span className="deployment__meta backup-history__note">
                      {size(backup.sizeBytes)} · {backup.note} · key {backup.keyFingerprint}
                      {backup.version ? ` · ${backup.version}` : ""}
                    </span>
                  ) : null}
                  {backup.status === "succeeded" ? (
                    <span className="deployment__meta backup-history__note">
                      {backup.destination === "local" ? "On this server only" : backup.storagePath}
                    </span>
                  ) : null}
                  {backup.status === "succeeded" && backup.destination === "s3" ? (
                    <span className="deployment__meta backup-history__note">
                      {backup.drillState === "succeeded" && backup.drilledAt
                        ? `Bucket copy restored in a drill on ${dateTime.format(backup.drilledAt)} UTC`
                        : backup.drillState === "failed"
                          ? `Bucket copy drill failed: ${backup.drillNote}`
                          : "Bucket copy not drilled yet"}
                    </span>
                  ) : null}
                  {backup.error ? <span className="deployment__error">{backup.error}</span> : null}
                </div>
                <span className={CHIPS[backup.status].className}>{CHIPS[backup.status].label}</span>
                {backup.status === "succeeded" && backup.destination === "local" ? (
                  <a className="btn btn--quiet" href={`/api/panel-backups/${backup.id}/download`}>
                    <Download size={16} strokeWidth={1.75} aria-hidden />
                    Download
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="page__section">
        <h2 className="section-head__title">Restore on a new server</h2>
        <div className="page__card">
          <p className="panel-backup__step">
            Run the installer of this version or a later one with the copy and the key. It refuses
            an install that already has accounts, and a key that does not match.
          </p>
          <pre className="panel-backup__command">
            {"sudo ENCRYPTION_KEY='your key' bash install.sh --restore enerthya-panel-….dump"}
          </pre>
          <p className="panel-backup__step">
            Everyone signs in again, and each application needs a new deployment. Databases you
            created come back as entries only: restore their own backups.
          </p>
        </div>
      </section>
    </>
  );
}
