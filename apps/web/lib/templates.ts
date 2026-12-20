import { createApplication } from "./applications";
import { DeploymentQuotaError, QueueUnavailableError, startDeployment } from "./deployments";
import { saveEnvVar } from "./env-vars";
import { loadServiceTemplates } from "./template-catalog";
import { resolveTemplateVariables } from "./validation/template";

export class TemplateNotFoundError extends Error {}
export class TemplateVariableError extends Error {}

export type TemplateCreation = {
  applicationId: string;
  /** Set when the first deployment was queued; null when it was refused. */
  deploymentId: string | null;
  /** Why the deployment was not queued, after the application row was stored. */
  warning: string | null;
};

/**
 * Creates the image application a catalog entry describes, stores the resolved
 * variables encrypted, then queues the first deployment. The application row is
 * the durable result: a queue that is down leaves it in place and reports why
 * nothing was deployed, instead of discarding what the operator asked for.
 */
export async function createApplicationFromTemplate(
  organizationId: string,
  templateId: string,
  input: { name: string; environmentId: string; variables: Record<string, string> },
): Promise<TemplateCreation> {
  const template = (await loadServiceTemplates()).find((entry) => entry.id === templateId) ?? null;
  if (!template) throw new TemplateNotFoundError("That template does not exist.");

  const resolved = resolveTemplateVariables(template, input.variables);
  if (!resolved.ok) throw new TemplateVariableError(resolved.error);

  const applicationId = await createApplication(organizationId, {
    name: input.name || template.name,
    environmentId: input.environmentId,
    sourceType: "image",
    kind: "web",
    volumes: [],
    dataPaths: [...template.dataPaths],
    // Templates that keep data in a volume ship with automatic backups on,
    // so the first deploy is not the only copy.
    backupIntervalHours: template.dataPaths.length > 0 ? 24 : undefined,
    backupRetentionDays: template.dataPaths.length > 0 ? 7 : undefined,
    dockerImage: template.image,
    gitBranch: "main",
    buildType: "dockerfile",
    port: template.port,
    healthcheckPath: template.healthcheckPath,
  });

  for (const variable of resolved.values) {
    await saveEnvVar(organizationId, applicationId, {
      key: variable.key,
      value: variable.value,
      isBuildTime: false,
    });
  }

  try {
    const deploymentId = await startDeployment(organizationId, applicationId);
    return { applicationId, deploymentId, warning: null };
  } catch (error) {
    const reason =
      error instanceof DeploymentQuotaError || error instanceof QueueUnavailableError
        ? error.message
        : error instanceof Error
          ? error.message
          : "The first deployment could not be queued.";
    return { applicationId, deploymentId: null, warning: reason };
  }
}
