import { roleAtLeast } from "@enerthya/core/roles";
import { Boxes, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ApplicationActions } from "@/components/applications/ApplicationActions";
import { ApplicationForm } from "@/components/applications/ApplicationForm";
import { Reveal } from "@/components/motion/Reveal";
import { PageHeader } from "@/components/shell/PageHeader";
import { FormDialog } from "@/components/ui/Dialog";
import { listApplications } from "@/lib/applications";
import { currentOrganization } from "@/lib/current-org";
import { listRollbackCandidates } from "@/lib/deployments";
import { listHostnames } from "@/lib/domains";
import { listProjects } from "@/lib/projects";
import { ensureLocalServer, listServers } from "@/lib/servers";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Applications — Enerthya Host",
};

export default async function ApplicationsPage() {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  // The server picker needs the local row to exist, and only a server that
  // passed a connection test can be chosen; the local row is always allowed.
  await ensureLocalServer(context.organization.id);
  const [applications, projects, rollbackCandidates, servers, hostnames] = await Promise.all([
    listApplications(context.organization.id),
    listProjects(context.organization.id),
    listRollbackCandidates(context.organization.id),
    listServers(context.organization.id),
    listHostnames(context.organization.id),
  ]);
  const rollbackable = new Set(rollbackCandidates.map((candidate) => candidate.applicationId));
  const canWrite = roleAtLeast(context.role, "admin");
  const environments = projects.flatMap((project) =>
    project.environments.map((environment) => ({
      id: environment.id,
      label: `${project.name} · ${environment.slug}`,
    })),
  );

  return (
    <>
      <PageHeader
        label="Applications"
        title={
          applications.length === 1 ? "1 application." : `${applications.length} applications.`
        }
        icon={<Boxes size={22} strokeWidth={1.75} aria-hidden />}
      >
        An application is a repository or image attached to one environment. Deploying it pulls or
        builds the image, starts the container and waits for its health check before the previous
        one stops.
      </PageHeader>

      {applications.length === 0 ? (
        <div className="empty">
          <Boxes size={28} strokeWidth={1.5} aria-hidden />
          <strong className="label">No applications yet</strong>
          <p>
            {environments.length === 0
              ? "Create a project first: every application belongs to an environment."
              : "Create the first one with the form below, then press Deploy to build and run it."}
          </p>
        </div>
      ) : (
        <Reveal>
          <ul className="projects">
            {applications.map((application) => (
              <li className="project" key={application.id}>
                <div className="project__id">
                  <Link className="project__name" href={`/applications/${application.id}`}>
                    {application.name}
                  </Link>
                  <span className="project__slug">
                    {application.sourceType === "git"
                      ? `${application.gitUrl} · ${application.gitBranch}`
                      : application.dockerImage}
                  </span>
                  <span className="project__description">
                    {application.projectName} · {application.environmentSlug} ·{" "}
                    {application.kind === "compose"
                      ? "docker-compose.yml"
                      : `${application.buildType} · :${application.port}`}
                  </span>
                </div>
                <ul className="env-chips" aria-label="Kind">
                  <li className="env-chip">{application.kind}</li>
                </ul>
                {canWrite ? (
                  <ApplicationActions
                    id={application.id}
                    name={application.name}
                    hostnames={hostnames
                      .filter((domain) => domain.applicationId === application.id)
                      .map((domain) => domain.hostname)}
                    canRollback={rollbackable.has(application.id)}
                    mayHoldData={application.kind === "compose" || Boolean(application.dataPaths)}
                  />
                ) : null}
              </li>
            ))}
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
                Create an application
              </button>
            }
            title="Create an application"
            description="It deploys from a Git repository or a Docker image, builds, and the worker swaps it in once its health check passes."
          >
            <ApplicationForm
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
      {!canWrite ? (
        <p className="ledger__foot">Your role is read-only here. An owner or admin can create.</p>
      ) : null}
    </>
  );
}
