import { deploymentStatus } from "@enerthya/db";
import { Button } from "@enerthya/ui/button";
import { ArrowRight, Rocket } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shell/PageHeader";
import { RefreshWhileWaiting } from "@/components/shell/RefreshWhileWaiting";
import { StatusDot, statusLabel } from "@/components/shell/StatusDot";
import { listApplications } from "@/lib/applications";
import { currentOrganization } from "@/lib/current-org";
import {
  DEPLOYMENTS_PER_PAGE,
  type DeploymentSearchParams,
  deploymentHistoryQuery,
  deploymentHistorySearch,
} from "@/lib/deployment-history";
import { formatDeploymentTimestamp, listDeployments } from "@/lib/deployments";
import { deploymentInProgress } from "@/lib/in-progress";
import { listServers } from "@/lib/servers";
import "./deployments.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Deployments — Enerthya Host",
};

export default async function DeploymentsPage({
  searchParams,
}: {
  searchParams: Promise<DeploymentSearchParams>;
}) {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const filters = deploymentHistorySearch.parse(await searchParams);
  const { application, environment, status, server, page } = filters;
  const hasFilters = Boolean(application || environment || status || server);
  const [attempts, applications, servers] = await Promise.all([
    listDeployments(context.organization.id, DEPLOYMENTS_PER_PAGE + 1, {
      applicationId: application || undefined,
      environment: environment || undefined,
      status: status || undefined,
      serverId: server || undefined,
      offset: (page - 1) * DEPLOYMENTS_PER_PAGE,
    }),
    listApplications(context.organization.id),
    listServers(context.organization.id),
  ]);
  const environments = [...new Set(applications.map((app) => app.environmentSlug))].sort();
  const deployments = attempts.slice(0, DEPLOYMENTS_PER_PAGE);
  const hasOlder = attempts.length > DEPLOYMENTS_PER_PAGE;
  if (page > 1 && deployments.length === 0) {
    redirect(`/deployments${deploymentHistoryQuery({ ...filters, page: 1 })}`);
  }
  const query = deploymentHistoryQuery(filters);

  return (
    <div className="deployment-history">
      <RefreshWhileWaiting
        waiting={deployments.some((deployment) => deploymentInProgress(deployment.status))}
        forMinutes={60}
      />
      <PageHeader
        label="Deployment history"
        title={
          deployments.length === 0 && !hasFilters ? "Nothing has been deployed." : "Deployments"
        }
        icon={<Rocket size={22} strokeWidth={1.75} aria-hidden />}
      >
        Open an attempt to check its status, source, and log.
      </PageHeader>

      {applications.length > 0 || hasFilters ? (
        <form
          key={query}
          action="/deployments"
          method="get"
          className="deployment-history__filters"
        >
          <div className="deployment-history__filter">
            <label htmlFor="deployment-application-filter">Application</label>
            <select
              id="deployment-application-filter"
              name="application"
              defaultValue={application}
            >
              <option value="">All applications</option>
              {application && !applications.some((app) => app.id === application) ? (
                <option value={application}>Unavailable application</option>
              ) : null}
              {applications.map((app) => (
                <option key={app.id} value={app.id}>
                  {app.name} · {app.projectName} · {app.environmentSlug}
                </option>
              ))}
            </select>
          </div>
          <div className="deployment-history__filter">
            <label htmlFor="deployment-environment-filter">Environment</label>
            <select
              id="deployment-environment-filter"
              name="environment"
              defaultValue={environment}
            >
              <option value="">All environments</option>
              {environment && !environments.includes(environment) ? (
                <option value={environment}>Unavailable environment</option>
              ) : null}
              {environments.map((slug) => (
                <option key={slug} value={slug}>
                  {slug}
                </option>
              ))}
            </select>
          </div>
          <div className="deployment-history__filter">
            <label htmlFor="deployment-server-filter">Server</label>
            <select id="deployment-server-filter" name="server" defaultValue={server}>
              <option value="">All servers</option>
              {server && !servers.some((candidate) => candidate.id === server) ? (
                <option value={server}>Unavailable server</option>
              ) : null}
              {servers.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </option>
              ))}
            </select>
          </div>
          <div className="deployment-history__filter">
            <label htmlFor="deployment-status-filter">Status</label>
            <select id="deployment-status-filter" name="status" defaultValue={status}>
              <option value="">All statuses</option>
              {deploymentStatus.enumValues.map((value) => (
                <option key={value} value={value}>
                  {statusLabel(value)}
                </option>
              ))}
            </select>
          </div>
          <div className="deployment-history__filter-actions">
            <Button type="submit" className="deployment-history__button">
              Apply filters
            </Button>
            {hasFilters ? (
              <Button asChild variant="ghost" className="deployment-history__button">
                <Link href="/deployments">Clear</Link>
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}

      {deployments.length === 0 ? (
        <div className="deployment-history__empty">
          <Rocket size={28} strokeWidth={1.5} aria-hidden />
          <h2>{hasFilters ? "No matching deployments" : "No deployment attempts yet"}</h2>
          <p>
            {hasFilters
              ? "Try a different application, environment, or status."
              : "Deploy an application to see its result here."}
          </p>
          {!hasFilters ? (
            <Button asChild variant="outline" className="deployment-history__button">
              <Link href="/applications">Open applications</Link>
            </Button>
          ) : null}
        </div>
      ) : (
        <ul className="deployment-history__records" aria-label="Deployment attempts">
          {deployments.map((deployment) => {
            const date = deployment.startedAt ?? deployment.createdAt;
            return (
              <li id={`deployment-${deployment.id}`} key={deployment.id}>
                <Link
                  className="deployment-history__record"
                  href={`/deployments/${deployment.id}${query}`}
                  prefetch={false}
                >
                  <span className="deployment-history__name">
                    <strong>{deployment.applicationName}</strong>
                    <span className="deployment__meta">
                      {deployment.projectName} · {deployment.environmentSlug}
                    </span>
                  </span>
                  <time
                    className="deployment__meta deployment-history__time"
                    dateTime={date.toISOString()}
                  >
                    {formatDeploymentTimestamp(date)}
                  </time>
                  <span className="deployment-history__status">
                    <StatusDot status={deployment.status} />
                    <ArrowRight size={16} aria-hidden="true" />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {page > 1 || hasOlder ? (
        <nav className="deployment-history__pagination" aria-label="Deployment history pages">
          {page > 1 ? (
            <Button asChild variant="outline" className="deployment-history__button">
              <Link href={`/deployments${deploymentHistoryQuery({ ...filters, page: page - 1 })}`}>
                Newer attempts
              </Link>
            </Button>
          ) : null}
          {hasOlder ? (
            <Button asChild variant="outline" className="deployment-history__button">
              <Link href={`/deployments${deploymentHistoryQuery({ ...filters, page: page + 1 })}`}>
                Older attempts
              </Link>
            </Button>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
