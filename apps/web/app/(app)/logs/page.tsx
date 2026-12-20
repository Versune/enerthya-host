import type { DeploymentLogMatch, RuntimeLogMatch } from "@enerthya/db";
import { Button } from "@enerthya/ui/button";
import { ArrowRight, ScrollText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shell/PageHeader";
import { StatusDot, statusLabel } from "@/components/shell/StatusDot";
import { listApplications } from "@/lib/applications";
import { currentOrganization } from "@/lib/current-org";
import { searchContainerLogs, searchLogs } from "@/lib/deployment-logs";
import { formatDeploymentTimestamp } from "@/lib/deployments";
import "../deployments/deployments.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Logs — Enerthya Host",
};

export default async function LogsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; application?: string; source?: string }>;
}) {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const search = await searchParams;
  const query = (search.q ?? "").trim().slice(0, 200);
  const applicationId = (search.application ?? "").trim();
  const source = search.source === "runtime" ? "runtime" : "deployment";
  const [applications, matches] = await Promise.all([
    listApplications(context.organization.id),
    source === "runtime"
      ? searchContainerLogs(context.organization.id, { query, applicationId })
      : searchLogs(context.organization.id, { query, applicationId }),
  ]);
  const runtimeMatches: RuntimeLogMatch[] =
    source === "runtime" ? (matches as RuntimeLogMatch[]) : [];
  const deploymentMatches: DeploymentLogMatch[] =
    source === "deployment" ? (matches as DeploymentLogMatch[]) : [];
  const application = applications.find((entry) => entry.id === applicationId);

  return (
    <div className="deployment-history">
      <PageHeader
        label="Logs"
        title={
          query
            ? `Matches for “${query}”`
            : source === "runtime"
              ? "Container logs"
              : "Deployment logs"
        }
        icon={<ScrollText size={22} strokeWidth={1.75} aria-hidden />}
      >
        Search stored deployment output or collected container output across your applications. Live
        tailing stays on each deployment page, and an application&apos;s log retention setting
        decides how long stored logs are kept.
      </PageHeader>

      <form action="/logs" method="get" className="deployment-history__filters">
        <div className="deployment-history__filter">
          <label htmlFor="logs-query">Search</label>
          <input
            id="logs-query"
            name="q"
            type="search"
            defaultValue={query}
            maxLength={200}
            placeholder="error, health check, npm install…"
            autoComplete="off"
          />
        </div>
        <div className="deployment-history__filter">
          <label htmlFor="logs-source">Source</label>
          <select id="logs-source" name="source" defaultValue={source}>
            <option value="deployment">Deployment logs</option>
            <option value="runtime">Container output</option>
          </select>
        </div>
        <div className="deployment-history__filter">
          <label htmlFor="logs-application">Application</label>
          <select id="logs-application" name="application" defaultValue={applicationId}>
            <option value="">All applications</option>
            {application && !applications.some((entry) => entry.id === applicationId) ? (
              <option value={applicationId}>Unavailable application</option>
            ) : null}
            {applications.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name} · {entry.projectName} · {entry.environmentSlug}
              </option>
            ))}
          </select>
        </div>
        <div className="deployment-history__filter-actions">
          <Button type="submit">Search logs</Button>
          {matches.length > 0 ? (
            <a
              className="btn btn--ghost"
              href={`/api/logs/export?source=${encodeURIComponent(source)}${query ? `&q=${encodeURIComponent(query)}` : ""}${
                applicationId ? `&application=${encodeURIComponent(applicationId)}` : ""
              }`}
              download
            >
              Download matches ({matches.length})
            </a>
          ) : null}
        </div>
      </form>

      {matches.length === 0 ? (
        <div className="empty">
          <ScrollText size={28} strokeWidth={1.5} aria-hidden />
          <strong className="label">{query ? "No matching log lines" : "No stored logs"}</strong>
          <p>
            {query
              ? "Try a shorter term, another application, or open a deployment to see its full log."
              : source === "runtime"
                ? "The worker stores container output once an application is running."
                : "Deployment output appears here once applications have deployed."}
          </p>
        </div>
      ) : (
        <ul className="projects" aria-label="Log matches">
          {runtimeMatches.map((match) => (
            <li className="project" key={`runtime-${match.id}`}>
              <div className="project__id">
                <span className="project__name">{match.applicationName}</span>
                <span className="deployment__meta">{formatDeploymentTimestamp(match.at)}</span>
                <pre className="task-output">{match.snippet}</pre>
              </div>
              <div className="project__actions">
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/applications/${match.applicationId}`}>
                    Container output <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </li>
          ))}
          {deploymentMatches.map((match) => (
            <li className="project" key={match.id}>
              <div className="project__id">
                <span className="project__name">{match.applicationName}</span>
                <span className="deployment__meta">
                  <StatusDot status={match.status} /> {statusLabel(match.status)} ·{" "}
                  {formatDeploymentTimestamp(match.startedAt ?? match.createdAt)}
                </span>
                <pre className="task-output">{match.snippet}</pre>
              </div>
              <div className="project__actions">
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/deployments/${match.id}`}>
                    Open deployment <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
