import { roleAtLeast } from "@enerthya/core/roles";
import { LayoutTemplate, Plus, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MotionCard } from "@/components/motion/MotionCard";
import { Reveal } from "@/components/motion/Reveal";
import { PageHeader } from "@/components/shell/PageHeader";
import { TemplateForm } from "@/components/templates/TemplateForm";
import { FormDialog } from "@/components/ui/Dialog";
import { currentOrganization } from "@/lib/current-org";
import { listProjects } from "@/lib/projects";
import { loadServiceTemplates } from "@/lib/template-catalog";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Templates — Enerthya Host",
};

export default async function TemplatesPage() {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const projects = await listProjects(context.organization.id);
  const templates = await loadServiceTemplates();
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
        label="Templates"
        title={templates.length === 1 ? "1 template." : `${templates.length} templates.`}
        icon={<LayoutTemplate size={22} strokeWidth={1.75} aria-hidden />}
      >
        A curated image, its port and its health-check path. Creating one stores an application and
        queues its first deployment; nothing else is configured for you.
      </PageHeader>

      {environments.length === 0 ? (
        <div className="empty">
          <LayoutTemplate size={28} strokeWidth={1.5} aria-hidden />
          <strong className="label">No environment yet</strong>
          <p>
            Every application belongs to an environment. Create a project with an environment first,
            then return here.
          </p>
        </div>
      ) : null}

      <Reveal>
        <ul className="templates">
          {templates.map((template) => (
            <li key={template.id}>
              <MotionCard className="template">
                <div>
                  <h2 className="template__title">{template.name}</h2>
                  <span className="deployment__meta">{template.summary}</span>
                </div>
                <span className="template-description">{template.description}</span>
                {template.caveat ? (
                  <span className="template-caveat">{template.caveat}</span>
                ) : null}
                <span className="template__image">
                  {template.image} · port {template.port} · {template.healthcheckPath}
                </span>
                <a
                  className="link template__docs"
                  href={template.docsUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Documentation ↗
                </a>

                {canWrite && environments.length > 0 ? (
                  <div className="add-project">
                    <FormDialog
                      wide
                      trigger={
                        <button className="btn btn--quiet" type="button">
                          <Plus size={16} strokeWidth={1.75} aria-hidden />
                          Create and deploy
                        </button>
                      }
                      title="Create and deploy"
                      description="Creates an application from this template, stores its variables encrypted and queues the first deployment."
                    >
                      <TemplateForm template={template} environments={environments} />
                    </FormDialog>
                  </div>
                ) : null}
              </MotionCard>
            </li>
          ))}
        </ul>
      </Reveal>

      {canWrite ? (
        <p className="ledger__foot">
          <ShieldCheck size={14} strokeWidth={1.75} aria-hidden />
          Variables are stored encrypted. The panel never reads them back.
        </p>
      ) : (
        <p className="ledger__foot">Your role is read-only here. An owner or admin can create.</p>
      )}
    </>
  );
}
