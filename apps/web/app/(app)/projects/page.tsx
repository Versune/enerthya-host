import { roleAtLeast } from "@enerthya/core/roles";
import { FolderKanban, FolderPlus } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProjectActions } from "@/components/projects/ProjectActions";
import { ProjectForm } from "@/components/projects/ProjectForm";
import { PageHeader } from "@/components/shell/PageHeader";
import { FormDialog } from "@/components/ui/Dialog";
import { listApplications } from "@/lib/applications";
import { currentOrganization } from "@/lib/current-org";
import { listManagedDatabases } from "@/lib/databases";
import { listProjects } from "@/lib/projects";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Projects — Enerthya Host",
};

export default async function ProjectsPage() {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const [projects, applications, databases] = await Promise.all([
    listProjects(context.organization.id),
    listApplications(context.organization.id),
    listManagedDatabases(context.organization.id),
  ]);
  const canWrite = roleAtLeast(context.role, "admin");

  return (
    <>
      <PageHeader
        label="Projects"
        title={projects.length === 1 ? "1 project." : `${projects.length} projects.`}
        icon={<FolderKanban size={22} strokeWidth={1.75} aria-hidden />}
      >
        A project groups environments and the applications inside them. Every project starts with
        production and staging; an application will attach to one of them.
      </PageHeader>

      {projects.length === 0 ? (
        <div className="empty">
          <FolderKanban size={28} strokeWidth={1.5} aria-hidden />
          <strong className="label">No projects yet</strong>
          <p>
            Create the first one with the form below. It gets a slug, a production environment and a
            staging environment in one step.
          </p>
        </div>
      ) : (
        <ul className="projects">
          {projects.map((project) => (
            <li className="project" key={project.id}>
              <div className="project__id">
                <span className="project__name">{project.name}</span>
                <span className="project__slug">{project.slug}</span>
                {project.description ? (
                  <span className="project__description">{project.description}</span>
                ) : null}
              </div>
              <ul className="env-chips" aria-label="Environments">
                {project.environments.map((environment) => (
                  <li className="env-chip" key={environment.id}>
                    {environment.slug}
                  </li>
                ))}
              </ul>
              {canWrite ? (
                <ProjectActions
                  id={project.id}
                  name={project.name}
                  applications={applications
                    .filter((application) => application.projectId === project.id)
                    .map((application) => application.name)}
                  databases={databases
                    .filter((database) =>
                      project.environments.some(({ id }) => id === database.environmentId),
                    )
                    .map((database) => database.name)}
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
                <FolderPlus size={16} strokeWidth={1.75} aria-hidden />
                Create a project
              </button>
            }
            title="Create a project"
            description="It gets a slug, a production environment and a staging environment in one step."
          >
            <ProjectForm />
          </FormDialog>
        </div>
      ) : (
        <p className="ledger__foot">
          Your role is read-only here. An owner or admin can create projects.
        </p>
      )}
    </>
  );
}
