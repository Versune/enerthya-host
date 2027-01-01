import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/shell/PageHeader";
import { RefreshWhileWaiting } from "@/components/shell/RefreshWhileWaiting";
import { StatusDot } from "@/components/shell/StatusDot";
import { listApplications } from "@/lib/applications";
import { currentOrganization } from "@/lib/current-org";
import { formatDeploymentTimestamp, listDeployments } from "@/lib/deployments";
import { listServers } from "@/lib/servers";
import "../../deployments/deployments.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Server — Enerthya Host",
};

const SERVER_STATUS = {
  ready: "ready",
  pending: "not tested",
  unreachable: "unreachable",
} as const;

export default async function ServerPage({ params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const { id } = await params;
  const server = (await listServers(context.organization.id)).find(
    (candidate) => candidate.id === id,
  );
  if (!server) notFound();

  const [applications, deployments] = await Promise.all([
    listApplications(context.organization.id),
    listDeployments(context.organization.id, 50),
  ]);
  const apps = applications.filter((application) => application.serverId === server.id);
  const runs = deployments.filter((deployment) => deployment.serverId === server.id);

  return (
    <>
      <RefreshWhileWaiting
        waiting={runs.some((run) => run.status === "queued" || run.status === "running")}
      />
      <PageHeader title={server.name}>
        {server.username}@{server.host}:{server.port} · {SERVER_STATUS[server.status]} ·
        {server.runtime ? ` ${server.runtime}` : " no runtime"}
        {server.lastProbeAt
          ? ` · probed ${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(server.lastProbeAt)} UTC`
          : " · never probed"}
        .
      </PageHeader>

      <p className="page__back">
        <Link href="/servers">
          <ArrowLeft size={14} strokeWidth={1.75} aria-hidden />
          All servers
        </Link>
      </p>

      <section className="page__section">
        <h2 className="section-head__title">Applications on this server ({apps.length})</h2>
        {apps.length === 0 ? (
          <p className="server__note">No application is assigned to this server.</p>
        ) : (
          <ul className="projects">
            {apps.map((application) => (
              <li className="project" key={application.id}>
                <div className="project__id">
                  <Link className="project__name" href={`/applications/${application.id}`}>
                    {application.name}
                  </Link>
                  <span className="project__description">
                    {application.projectName} · {application.environmentSlug}
                  </span>
                </div>
                <span className="env-chip">{application.kind}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="page__section">
        <h2 className="section-head__title">Deployments on this server ({runs.length})</h2>
        {runs.length === 0 ? (
          <p className="server__note">Nothing has been deployed to this server yet.</p>
        ) : (
          <ul className="rows deployment-history__records">
            {runs.map((run) => (
              <li key={run.id}>
                <Link className="deployment-history__record" href={`/deployments/${run.id}`}>
                  <span className="deployment-history__name">
                    <strong>{run.applicationName}</strong>
                    <span className="deployment__meta">
                      {run.projectName} · {run.environmentSlug}
                    </span>
                  </span>
                  <time
                    className="deployment__meta deployment-history__time"
                    dateTime={run.createdAt.toISOString()}
                  >
                    {formatDeploymentTimestamp(run.createdAt)}
                  </time>
                  <StatusDot status={run.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
