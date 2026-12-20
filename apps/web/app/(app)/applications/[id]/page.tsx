import { GIT_PROVIDERS, gitProviderLabel } from "@enerthya/core/git-provider";
import { describeLimits } from "@enerthya/core/resources";
import { roleAtLeast } from "@enerthya/core/roles";
import {
  ArrowLeft,
  Boxes,
  CalendarClock,
  Clock,
  Globe,
  HardDriveDownload,
  KeyRound,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Fragment } from "react";
import { ApplicationBackupActions } from "@/components/applications/ApplicationBackupActions";
import { ApplicationRestoreAction } from "@/components/applications/ApplicationRestoreAction";
import { ApplicationSettings } from "@/components/applications/ApplicationSettings";
import { ApplicationTaskActions } from "@/components/applications/ApplicationTaskActions";
import { ApplicationTaskForm } from "@/components/applications/ApplicationTaskForm";
import { ContainerLogs } from "@/components/applications/ContainerLogs";
import { ContainerStats } from "@/components/applications/ContainerStats";
import { DomainActions } from "@/components/applications/DomainActions";
import { DomainForm } from "@/components/applications/DomainForm";
import { DomainStatus } from "@/components/applications/DomainStatus";
import { EnvVarActions } from "@/components/applications/EnvVarActions";
import { EnvVarForm } from "@/components/applications/EnvVarForm";
import { RotateWebhookSecret } from "@/components/applications/RotateWebhookSecret";
import { ScanNowButton } from "@/components/applications/ScanNowButton";
import { TerminalPanel } from "@/components/applications/TerminalPanel";
import { ScheduleForm } from "@/components/databases/ScheduleForm";
import { DeploymentServiceList } from "@/components/deployments/DeploymentServiceList";
import { PageHeader } from "@/components/shell/PageHeader";
import { RefreshWhileWaiting } from "@/components/shell/RefreshWhileWaiting";
import { FormDialog } from "@/components/ui/Dialog";
import { listApplicationBackups } from "@/lib/application-backups";
import {
  getApplication,
  getDeployHook,
  getDeployKeyPublic,
  webhookSecretFor,
} from "@/lib/applications";
import { currentOrganization } from "@/lib/current-org";
import { latestDeployment, listDeploymentServices } from "@/lib/deployments";
import { listDomains } from "@/lib/domains";
import { listEnvVars } from "@/lib/env-vars";
import { listImageScans } from "@/lib/image-scans";
import { backupInProgress } from "@/lib/in-progress";
import { listPreviews } from "@/lib/previews";
import { listApplicationTasks } from "@/lib/tasks";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Application — Enerthya Host",
};

export default async function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const { id } = await params;
  const application = await getApplication(context.organization.id, id);
  if (!application) notFound();

  const [envVars, hook, domainList, deployKey, tasks, scans, previews, backups] = await Promise.all(
    [
      listEnvVars(context.organization.id, id),
      getDeployHook(context.organization.id, id),
      listDomains(context.organization.id, id),
      getDeployKeyPublic(context.organization.id, id),
      listApplicationTasks(context.organization.id, id),
      listImageScans(context.organization.id, id),
      listPreviews(context.organization.id, id),
      listApplicationBackups(context.organization.id, id, 5),
    ],
  );
  const latestScan = scans[0] ?? null;
  const canWrite = roleAtLeast(context.role, "admin");
  // A row with no server, or the local row, deploys here. Anything else runs
  // on another machine and, in this release, is not served by a proxy.
  const isRemote = application.serverId !== null && application.serverIsLocal === false;
  // The secret signs a deploy: only a role that could deploy sees it.
  const webhookSecret = canWrite && hook ? await webhookSecretFor(hook) : null;
  const source =
    application.sourceType === "git"
      ? `${application.gitUrl} · ${application.gitBranch}`
      : (application.dockerImage ?? "image");
  // Only a Compose application has per-service rows; a single container has none.
  const lastDeployment =
    application.kind === "compose"
      ? await latestDeployment(context.organization.id, application.id)
      : null;
  const services = lastDeployment ? await listDeploymentServices(lastDeployment.id) : [];

  return (
    <>
      <PageHeader
        label="Application"
        title={application.name}
        icon={<Boxes size={22} strokeWidth={1.75} aria-hidden />}
      >
        {application.projectName} · {application.environmentSlug} · {source}
        {application.kind === "compose"
          ? " · compose stack"
          : ` · ${application.buildType}${
              application.kind === "web" ? ` · :${application.port}` : " · background service"
            }`}
        {` · ${describeLimits(application)}`}
        {application.kind === "compose" ? " per service" : ""}
        {isRemote ? ` · on ${application.serverName}` : ""}
      </PageHeader>

      <p className="page__back">
        <Link href="/applications">
          <ArrowLeft size={14} strokeWidth={1.75} aria-hidden />
          All applications
        </Link>
      </p>

      <section className="page__section">
        <h2 className="section-head__title">Runtime</h2>
        <p className="page__lede">
          The running container's output, streamed while this section is open. The worker reads it
          and publishes each line; the panel never touches the runtime.
        </p>
        <div className="page__card">
          <ContainerStats applicationId={application.id} />
          <ContainerLogs
            applicationId={application.id}
            services={
              services.length > 0
                ? services.map((entry) => ({ service: entry.service }))
                : undefined
            }
          />
          {canWrite ? <TerminalPanel applicationId={application.id} /> : null}
        </div>
      </section>

      {application.kind === "compose" && services.length > 0 ? (
        <section className="page__section">
          <h2 className="section-head__title">Services</h2>
          <p className="page__lede">
            The services of the last deployment, each with the status the worker recorded. A failed
            service names its own error; the rest of the stack keeps its status.
          </p>
          <DeploymentServiceList services={services} />
        </section>
      ) : null}

      {application.previewsEnabled || previews.length > 0 ? (
        <section className="page__section">
          <h2 className="section-head__title">Preview deployments</h2>
          <p className="page__lede">
            Each pull request targeting {application.gitBranch} gets its own application and
            deployment. Hostnames are &lt;slug&gt;-pr-&lt;number&gt;.
            {application.previewDomain ?? "preview domain"}. Closing or merging the pull request
            removes the preview and its data.
          </p>
          {previews.length === 0 ? (
            <div className="empty">
              <strong className="label">No open previews</strong>
              <p>Open a pull request against {application.gitBranch} to create one.</p>
            </div>
          ) : (
            <ul className="projects" aria-label="Preview applications">
              {previews.map((preview) => (
                <li className="project" key={preview.id}>
                  <div className="project__id">
                    <Link className="project__name" href={`/applications/${preview.id}`}>
                      {preview.name}
                    </Link>
                    <span className="deployment__meta">
                      <code>{preview.slug}</code> · branch <code>{preview.gitBranch}</code>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {isRemote && !application.serverServesDomains && domainList.length === 0 ? (
        <section className="page__section">
          <h2 className="section-head__title">Domains</h2>
          <p className="page__lede">
            This application runs on {application.serverName}, which does not serve domains: the
            container answers on that server's loopback only. Choose <strong>Serve domains</strong>{" "}
            for it on the <Link href="/servers">Servers</Link> page, then add a domain here.
          </p>
        </section>
      ) : application.kind !== "service" ? (
        <section className="page__section">
          <h2 className="section-head__title">Domains</h2>
          <p className="page__lede">
            Point the domain's DNS at{" "}
            {isRemote ? `${application.serverName} (${application.serverHost})` : "this server"},
            then add it here. While a deployment is running, the proxy obtains the certificate and
            serves the domain right away. The worker checks from this server whether each one works.
          </p>
          <RefreshWhileWaiting waiting={domainList.some((domain) => domain.status === "pending")} />

          {domainList.length === 0 ? (
            <div className="empty">
              <strong className="label">No domains</strong>
              <p>
                {canWrite
                  ? isRemote
                    ? "Add one below once its DNS record points there."
                    : "Add one below once its DNS record points here."
                  : "An admin can add domains here."}
              </p>
            </div>
          ) : (
            <ul className="projects">
              {domainList.map((domain) => (
                <li className="project" key={domain.id}>
                  <div className="project__id">
                    <span className="project__name">{domain.hostname}</span>
                    <DomainStatus domain={domain} />
                  </div>
                  {canWrite ? (
                    <DomainActions
                      applicationId={application.id}
                      domainId={domain.id}
                      hostname={domain.hostname}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}

          {canWrite ? (
            <div className="add-project">
              <FormDialog
                trigger={
                  <button className="btn btn--quiet" type="button">
                    <Globe size={16} strokeWidth={1.75} aria-hidden />
                    Add a domain
                  </button>
                }
                title="Add a domain"
                description="Point the DNS record at this server first. The worker checks the record and the proxy issues the certificate."
              >
                <DomainForm applicationId={application.id} />
              </FormDialog>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="page__section">
        <h2 className="section-head__title">Data backups</h2>
        <p className="page__lede">
          Each data folder is a Docker volume kept across deployments. A backup copies every folder
          into one archive, restores it into throwaway volumes and compares each file before the row
          counts as verified. A restore replaces the folders on this application: its containers
          stop while the archive is extracted and start again afterwards. The archive is taken while
          the application runs, so a file being written at that moment can land mid-write.
        </p>
        <RefreshWhileWaiting waiting={backups.some(backupInProgress)} forMinutes={60} />
        {!application.dataPaths || application.dataPaths.length === 0 ? (
          <div className="empty">
            <strong className="label">No data folders</strong>
            <p>Add one under Settings to keep its files across deployments and back them up.</p>
          </div>
        ) : (
          <>
            {backups.length === 0 ? (
              <div className="empty">
                <HardDriveDownload size={28} strokeWidth={1.5} aria-hidden />
                <strong className="label">No backups yet</strong>
                <p>
                  {canWrite
                    ? "Queue the first one below."
                    : "An admin can back up the data folders."}
                </p>
              </div>
            ) : (
              <ul className="projects" aria-label="Data backup records">
                {backups.map((backup) => (
                  <li className="project" key={backup.id}>
                    <div className="project__id">
                      <time className="project__name" dateTime={backup.createdAt.toISOString()}>
                        {backup.createdAt.toISOString().replace("T", " ").slice(0, 16)} UTC
                      </time>
                      {backup.error ? (
                        <span className="deployment__meta backup-history__note">
                          {backup.error}
                        </span>
                      ) : null}
                      {backup.restoreState ? (
                        <span className="deployment__meta backup-history__note">
                          {backup.restoreState === "succeeded"
                            ? "Data restored"
                            : `Restore ${backup.restoreState}`}
                          {backup.restoreNote ? ` · ${backup.restoreNote}` : null}
                        </span>
                      ) : null}
                    </div>
                    {canWrite && backup.status === "succeeded" ? (
                      <ApplicationRestoreAction backupId={backup.id} />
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
                      {backup.status === "succeeded" && backup.verifiedAt
                        ? "verified"
                        : backup.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <div className="project__actions">
              {canWrite ? <ApplicationBackupActions applicationId={application.id} /> : null}
              <Link
                className="btn btn--quiet"
                href={`/applications/${application.id}/backups`}
                aria-label={`Data backup history for ${application.name}`}
              >
                All backups
              </Link>
            </div>

            {canWrite ? (
              <div className="add-project">
                <FormDialog
                  trigger={
                    <button className="btn btn--quiet" type="button">
                      <CalendarClock size={16} strokeWidth={1.75} aria-hidden />
                      Automatic backups
                      {application.backupIntervalHours
                        ? ` · every ${application.backupIntervalHours}h`
                        : " · off"}
                    </button>
                  }
                  title="Automatic backups"
                  description="How often the worker backs up the data folders, and how many days each archive is kept."
                >
                  <ScheduleForm
                    endpoint={`/api/applications/${application.id}/backup-schedule`}
                    intervalHours={application.backupIntervalHours}
                    retentionDays={application.backupRetentionDays}
                    lastBackupAt={application.lastBackupAt?.toISOString().slice(0, 16) ?? null}
                  />
                </FormDialog>
              </div>
            ) : null}
          </>
        )}
      </section>

      <section className="page__section">
        <h2 className="section-head__title">Auto-deploy</h2>
        <p className="page__lede">
          GitHub calls this URL on every push. A push to <code>{application.gitBranch}</code> queues
          a deployment; anything else is ignored. The signature is verified with the secret below,
          so the URL alone cannot trigger anything. The deploy key is what lets a private repository
          be cloned — add it under the repository's Deploy keys, read-only.
        </p>
        {application.sourceType === "git" ? (
          <dl className="hook page__card">
            {GIT_PROVIDERS.map((provider) => (
              <Fragment key={provider}>
                <dt className="label">{gitProviderLabel(provider)} payload URL</dt>
                <dd className="hook__value">
                  {`${process.env.BETTER_AUTH_URL ?? ""}/api/webhooks/${provider}/${application.id}`}
                </dd>
              </Fragment>
            ))}
            <dt className="label">Secret</dt>
            <dd className="hook__value">
              {webhookSecret ?? (canWrite ? "no secret" : "only owners and admins can see it")}
              {canWrite ? <RotateWebhookSecret applicationId={application.id} /> : null}
            </dd>
            <dt className="label">Content type</dt>
            <dd className="hook__value">application/json</dd>
            {deployKey ? (
              <>
                <dt className="label">Deploy key (read-only)</dt>
                <dd className="hook__value">{deployKey}</dd>
              </>
            ) : null}
          </dl>
        ) : (
          <p className="deployment__meta">
            This application deploys an image, so there is nothing to hook a push to.
          </p>
        )}
      </section>

      <section className="page__section">
        <h2 className="section-head__title">Tasks and cron</h2>
        <p className="page__lede">
          A task is a named command run inside the application&apos;s running container on a
          five-field UTC cron schedule, or on demand. Like the web terminal, it runs inside the
          container and never on the host.
        </p>

        {tasks.length === 0 ? (
          <div className="empty">
            <strong className="label">No tasks</strong>
            <p>
              {canWrite
                ? "Add one below. The worker runs it on its schedule and records the last result."
                : "An admin can add scheduled tasks here."}
            </p>
          </div>
        ) : (
          <ul className="projects" aria-label="Scheduled tasks">
            {tasks.map((task) => (
              <li className="project" key={task.id}>
                <div className="project__id">
                  <span className="project__name">{task.name}</span>
                  <span className="deployment__meta">
                    <Clock size={12} strokeWidth={1.75} aria-hidden /> <code>{task.schedule}</code>
                    {" · "}
                    <code>{task.command}</code>
                    {task.enabled ? "" : " · disabled"}
                  </span>
                  {task.lastRunAt ? (
                    <span className="deployment__meta">
                      last run {task.lastRunAt.toISOString().replace("T", " ").slice(0, 16)} UTC
                      {task.lastError ? ` · ${task.lastError}` : ""}
                    </span>
                  ) : null}
                  {task.lastOutput ? (
                    <div className="add-project">
                      <FormDialog
                        wide
                        trigger={
                          <button className="btn btn--quiet" type="button">
                            Last output
                          </button>
                        }
                        title="Last output"
                        description={`What ${task.name} printed on its last run.`}
                      >
                        <pre className="task-output">{task.lastOutput}</pre>
                      </FormDialog>
                    </div>
                  ) : null}
                </div>
                {canWrite ? (
                  <ApplicationTaskActions
                    taskId={task.id}
                    name={task.name}
                    enabled={task.enabled}
                  />
                ) : null}
                <span
                  className={`env-chip${
                    task.lastStatus === "failed"
                      ? " env-chip--failed"
                      : task.lastStatus === "succeeded"
                        ? " env-chip--verified"
                        : ""
                  }`}
                >
                  {task.lastStatus ?? "never ran"}
                </span>
              </li>
            ))}
          </ul>
        )}

        {canWrite ? (
          <div className="add-project">
            <FormDialog
              wide
              trigger={
                <button className="btn btn--quiet" type="button">
                  <Clock size={16} strokeWidth={1.75} aria-hidden />
                  Add a task
                </button>
              }
              title="Add a task"
              description="A named command the worker runs inside the running container on a UTC cron schedule. Like the web terminal, it never runs on the host."
            >
              <ApplicationTaskForm applicationId={application.id} />
            </FormDialog>
          </div>
        ) : null}
      </section>

      <section className="page__section">
        <h2 className="section-head__title">Image security</h2>
        <p className="page__lede">
          Scans the image the last deployment produced with Trivy. The worker exports that image
          from the runtime and runs the scanner in a throwaway container without the Docker socket;
          the counts and the first findings are stored with the scan.
        </p>
        <RefreshWhileWaiting
          waiting={latestScan?.status === "queued" || latestScan?.status === "running"}
        />
        {canWrite ? (
          <div className="project__actions">
            <ScanNowButton applicationId={application.id} />
          </div>
        ) : null}

        {latestScan ? (
          <div className="page__card">
            <span className="deployment__meta">
              <code>{latestScan.imageTag}</code> ·{" "}
              {latestScan.status === "succeeded"
                ? `${latestScan.total} findings · ${latestScan.fixable} with a fix`
                : latestScan.status}{" "}
              ·{" "}
              {latestScan.finishedAt
                ? `${latestScan.finishedAt.toISOString().replace("T", " ").slice(0, 16)} UTC`
                : `${latestScan.createdAt.toISOString().replace("T", " ").slice(0, 16)} UTC`}
            </span>
            {latestScan.status === "succeeded" ? (
              <>
                <p className="deployment__meta">
                  Critical {latestScan.critical} · High {latestScan.high} · Medium{" "}
                  {latestScan.medium} · Low {latestScan.low}
                  {latestScan.unknown ? ` · Unknown ${latestScan.unknown}` : ""}
                </p>
                {latestScan.findings && latestScan.findings.length > 0 ? (
                  <div className="add-project">
                    <FormDialog
                      wide
                      trigger={
                        <button className="btn btn--quiet" type="button">
                          First findings
                        </button>
                      }
                      title="First findings"
                      description="The findings the newest scan reported, as the scanner listed them."
                    >
                      <ul className="projects">
                        {latestScan.findings.slice(0, 20).map((finding) => (
                          <li
                            className="project"
                            key={`${finding.id}:${finding.package}:${finding.installedVersion}:${finding.target}`}
                          >
                            <div className="project__id">
                              <span className="project__name">
                                {finding.id} · {finding.severity}
                              </span>
                              <span className="deployment__meta">
                                <code>{finding.package}</code> {finding.installedVersion}
                                {finding.fixedVersion
                                  ? ` → fixed in ${finding.fixedVersion}`
                                  : " · no fix yet"}
                                {finding.title ? ` · ${finding.title}` : ""}
                              </span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </FormDialog>
                  </div>
                ) : (
                  <p className="deployment__meta">No vulnerabilities were reported.</p>
                )}
              </>
            ) : null}
            {latestScan.error ? (
              <p className="status" role="alert">
                <strong>The scan failed.</strong>
                {latestScan.error}
              </p>
            ) : null}
            {scans.length > 1 ? (
              <span className="deployment__meta">
                {scans.length} scans recorded; the newest is shown.
              </span>
            ) : null}
          </div>
        ) : (
          <div className="empty">
            <strong className="label">No scan yet</strong>
            <p>
              {canWrite
                ? "Deploy the application once, then scan the image it produced."
                : "An admin can scan the deployed image here."}
            </p>
          </div>
        )}
      </section>

      <section className="page__section">
        <h2 className="section-head__title">Environment variables</h2>
        <p className="page__lede">
          Stored encrypted with AES-256-GCM and only decrypted by the worker when it builds and
          starts the container. The panel shows the name and never the value.
        </p>

        {envVars.length === 0 ? (
          <div className="empty">
            <strong className="label">No variables</strong>
            <p>
              {canWrite
                ? "Add the first one below. It reaches the container on the next deployment."
                : "An admin can add variables here."}
            </p>
          </div>
        ) : (
          <ul className="projects">
            {envVars.map((envVar) => (
              <li className="project" key={envVar.id}>
                <div className="project__id">
                  <span className="project__name">{envVar.key}</span>
                  <span className="deployment__meta">
                    {"••••••••"}
                    {envVar.isBuildTime ? " · runtime and build" : " · runtime only"}
                  </span>
                </div>
                {canWrite ? (
                  <EnvVarActions applicationId={application.id} varId={envVar.id} />
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {canWrite ? (
          <div className="add-project">
            <FormDialog
              trigger={
                <button className="btn btn--quiet" type="button">
                  <KeyRound size={16} strokeWidth={1.75} aria-hidden />
                  Add a variable
                </button>
              }
              title="Add a variable"
              description="Stored encrypted with AES-256-GCM and only decrypted by the worker when it builds and starts the container. The panel shows the name and never the value."
            >
              <EnvVarForm applicationId={application.id} />
            </FormDialog>
          </div>
        ) : null}
      </section>

      {canWrite ? <ApplicationSettings application={application} /> : null}
    </>
  );
}
