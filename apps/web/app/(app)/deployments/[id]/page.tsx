import { Button } from "@enerthya/ui/button";
import { ArrowLeft, Rocket } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { DeploymentLog } from "@/components/deployments/DeploymentLog";
import { DeploymentServiceList } from "@/components/deployments/DeploymentServiceList";
import { PageHeader } from "@/components/shell/PageHeader";
import { RefreshWhileWaiting } from "@/components/shell/RefreshWhileWaiting";
import { StatusDot } from "@/components/shell/StatusDot";
import { getApplication } from "@/lib/applications";
import { currentOrganization } from "@/lib/current-org";
import {
  type DeploymentSearchParams,
  deploymentHistoryQuery,
  deploymentHistorySearch,
} from "@/lib/deployment-history";
import {
  formatDeploymentTimestamp,
  getDeploymentDetails,
  listDeploymentServices,
} from "@/lib/deployments";
import { deploymentInProgress } from "@/lib/in-progress";
import "../deployments.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Deployment details — Enerthya Host",
};

export default async function DeploymentDetailsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<DeploymentSearchParams>;
}) {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const [{ id }, search] = await Promise.all([params, searchParams]);
  const attempt = await getDeploymentDetails(context.organization.id, id);
  if (!attempt) notFound();

  const application = await getApplication(context.organization.id, attempt.applicationId);
  const services = application?.kind === "compose" ? await listDeploymentServices(attempt.id) : [];

  const query = deploymentHistoryQuery(deploymentHistorySearch.parse(search));
  const created = attempt.startedAt ?? attempt.createdAt;

  return (
    <div className="deployment-history">
      <RefreshWhileWaiting
        waiting={deploymentInProgress(attempt.status)}
        everyMs={2_000}
        forMinutes={60}
      />
      <div className="deployment-history__back">
        <Button asChild variant="ghost" className="deployment-history__button">
          <Link href={`/deployments${query}`}>
            <ArrowLeft aria-hidden="true" /> Deployment history
          </Link>
        </Button>
      </div>

      <PageHeader
        label="Deployment details"
        title={attempt.applicationName}
        icon={<Rocket size={22} strokeWidth={1.75} aria-hidden />}
      >
        {attempt.projectName} · {attempt.environmentSlug}
      </PageHeader>

      <dl className="deployment-history__facts">
        <div>
          <dt>Status</dt>
          <dd>
            <StatusDot status={attempt.status} />
          </dd>
        </div>
        <div>
          <dt>{attempt.startedAt ? "Started" : "Created"}</dt>
          <dd>
            <time dateTime={created.toISOString()}>{formatDeploymentTimestamp(created)}</time>
          </dd>
        </div>
        {attempt.finishedAt ? (
          <div>
            <dt>Finished</dt>
            <dd>
              <time dateTime={attempt.finishedAt.toISOString()}>
                {formatDeploymentTimestamp(attempt.finishedAt)}
              </time>
            </dd>
          </div>
        ) : null}
        {attempt.commitSha ? (
          <div>
            <dt>Commit</dt>
            <dd>
              <code>{attempt.commitSha}</code>
            </dd>
          </div>
        ) : null}
        {attempt.imageTag ? (
          <div>
            <dt>Image</dt>
            <dd>
              <code>{attempt.imageTag}</code>
            </dd>
          </div>
        ) : null}
        {attempt.rollbackOfId ? (
          <div>
            <dt>Rollback of</dt>
            <dd>
              <code>{attempt.rollbackOfId}</code>
            </dd>
          </div>
        ) : null}
        {attempt.serverName ? (
          <div>
            <dt>Server</dt>
            <dd>
              {attempt.serverId ? (
                <Link href={`/servers/${attempt.serverId}`}>{attempt.serverName}</Link>
              ) : (
                attempt.serverName
              )}
            </dd>
          </div>
        ) : null}
      </dl>

      {attempt.error ? (
        <section className="deployment-history__failure" aria-labelledby="deployment-failure">
          <h2 id="deployment-failure">Failure reason</h2>
          <p>{attempt.error}</p>
        </section>
      ) : null}

      {services.length > 0 ? (
        <section className="deployment-history__services" aria-labelledby="deployment-services">
          <h2 id="deployment-services">Services</h2>
          <DeploymentServiceList services={services} />
        </section>
      ) : null}

      <section className="deployment-history__log-section" aria-labelledby="deployment-log">
        <h2 id="deployment-log">Deployment log</h2>
        <DeploymentLog id={attempt.id} initial={attempt.log} status={attempt.status} />
      </section>
    </div>
  );
}
