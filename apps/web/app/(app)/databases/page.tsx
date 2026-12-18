import { roleAtLeast } from "@enerthya/core/roles";
import { CalendarClock, Database, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BackupActions } from "@/components/databases/BackupActions";
import { DatabaseActions } from "@/components/databases/DatabaseActions";
import { DatabaseForm } from "@/components/databases/DatabaseForm";
import { ScheduleForm } from "@/components/databases/ScheduleForm";
import { Reveal } from "@/components/motion/Reveal";
import { PageHeader } from "@/components/shell/PageHeader";
import { RefreshWhileWaiting } from "@/components/shell/RefreshWhileWaiting";
import { FormDialog } from "@/components/ui/Dialog";
import { currentOrganization } from "@/lib/current-org";
import { connectionStrings, listLatestBackups, listManagedDatabases } from "@/lib/databases";
import { backupInProgress } from "@/lib/in-progress";
import { listProjects } from "@/lib/projects";
import { ensureLocalServer, listServers } from "@/lib/servers";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Databases — Enerthya Host",
};

export default async function DatabasesPage() {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const canWrite = roleAtLeast(context.role, "admin");
  // As for applications: the local row always, a remote one once its probe passed.
  await ensureLocalServer(context.organization.id);
  const [databases, projects, backups, servers] = await Promise.all([
    listManagedDatabases(context.organization.id),
    listProjects(context.organization.id),
    listLatestBackups(context.organization.id),
    listServers(context.organization.id),
  ]);

  const latestBackup = new Map(backups.map((backup) => [backup.databaseId, backup]));

  const environments = projects.flatMap((project) =>
    project.environments.map((environment) => ({
      id: environment.id,
      label: `${project.name} · ${environment.slug}`,
    })),
  );

  const connections = new Map<string, { fromApplications: string; fromHost: string }>();
  if (canWrite) {
    for (const database of databases) {
      const urls = await connectionStrings(context.organization.id, database);
      if (urls) connections.set(database.id, urls);
    }
  }

  return (
    <>
      <RefreshWhileWaiting
        waiting={
          databases.some((database) => database.status === "provisioning") ||
          backups.some(backupInProgress)
        }
        forMinutes={60}
      />
      <PageHeader
        label="Databases"
        title={databases.length === 1 ? "1 database." : `${databases.length} databases.`}
        icon={<Database size={22} strokeWidth={1.75} aria-hidden />}
      >
        A Postgres, MySQL, MariaDB, MongoDB or Redis server created on this host, with its own
        volume and a generated password. The connection string is shown to admins once the container
        reports ready.
      </PageHeader>

      {databases.length === 0 ? (
        <div className="empty">
          <Database size={28} strokeWidth={1.5} aria-hidden />
          <strong className="label">No databases yet</strong>
          <p>
            {canWrite
              ? "Create one below. Provisioning takes a few seconds and runs in the worker."
              : "An admin can create databases here."}
          </p>
        </div>
      ) : (
        <Reveal>
          <ul className="projects">
            {databases.map((database) => {
              const urls = connections.get(database.id);
              const backup = latestBackup.get(database.id);
              return (
                <li className="project" key={database.id}>
                  <div className="project__id">
                    <span className="project__name">{database.name}</span>
                    <span className="project__description">
                      {database.engine} {database.version} · {database.projectName} ·{" "}
                      {database.environmentSlug}
                    </span>
                    {urls ? (
                      <dl className="connection">
                        <dt>
                          From applications in {database.projectName} · {database.environmentSlug}
                        </dt>
                        <dd>
                          <code>{urls.fromApplications}</code>
                        </dd>
                        <dt>From this host</dt>
                        <dd>
                          <code>{urls.fromHost}</code>
                        </dd>
                      </dl>
                    ) : null}
                    {backup ? (
                      <span className="deployment__meta backup-history__note">
                        last backup: {backup.status}
                        {backup.verifiedAt ? " · verified" : ""}
                        {backup.status === "failed" && backup.error ? ` · ${backup.error}` : ""}
                      </span>
                    ) : null}
                  </div>
                  <span
                    className={`env-chip${database.status === "failed" ? " env-chip--failed" : ""}`}
                  >
                    {database.status}
                  </span>
                  <div className="project__actions">
                    <Link
                      className="btn btn--quiet"
                      href={`/databases/${database.id}/backups`}
                      aria-label={`Backup history for ${database.name}`}
                    >
                      Backup history
                    </Link>
                    {canWrite ? (
                      <>
                        <BackupActions databaseId={database.id} />
                        <DatabaseActions id={database.id} />
                      </>
                    ) : null}
                  </div>
                  {canWrite ? (
                    <div className="project__schedule">
                      <FormDialog
                        trigger={
                          <button className="btn btn--quiet" type="button">
                            <CalendarClock size={16} strokeWidth={1.75} aria-hidden />
                            Backup schedule
                            {database.backupIntervalHours
                              ? ` · every ${database.backupIntervalHours}h`
                              : " · off"}
                          </button>
                        }
                        title={`Backup schedule · ${database.name}`}
                        description="How often the worker backs up this database, and how many days each archive is kept."
                      >
                        <ScheduleForm
                          endpoint={`/api/databases/${database.id}/schedule`}
                          intervalHours={database.backupIntervalHours}
                          retentionDays={database.backupRetentionDays}
                          lastBackupAt={database.lastBackupAt?.toISOString().slice(0, 16) ?? null}
                        />
                      </FormDialog>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Reveal>
      )}

      {canWrite && environments.length > 0 ? (
        <div className="add-project">
          <FormDialog
            wide
            trigger={
              <button className="btn btn--quiet" type="button">
                <Plus size={16} strokeWidth={1.75} aria-hidden />
                Create a database
              </button>
            }
            title="Create a database"
            description="Managed Postgres, MySQL or MariaDB on a server this install controls. The password is generated and stored encrypted."
          >
            <DatabaseForm
              environments={environments}
              servers={servers
                .filter((server) => server.isLocal || server.status === "ready")
                .map((server) => ({
                  id: server.id,
                  name: server.name,
                  host: server.host,
                  isLocal: server.isLocal,
                }))}
            />
          </FormDialog>
        </div>
      ) : null}
    </>
  );
}
