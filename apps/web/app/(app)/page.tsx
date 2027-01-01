import { roleAtLeast } from "@enerthya/core/roles";
import { getDb, getMemberRole } from "@enerthya/db";
import { Button } from "@enerthya/ui/button";
import { Boxes, FolderPlus, Server } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ExampleDeployment } from "@/components/deployments/ExampleDeployment";
import { MetricHistory } from "@/components/metrics/MetricHistory";
import { HostMeters } from "@/components/shell/HostStats";
import { RefreshWhileWaiting } from "@/components/shell/RefreshWhileWaiting";
import { StatusDot } from "@/components/shell/StatusDot";
import { getAuth } from "@/lib/auth";
import { formatDeploymentTimestamp, listDeployments } from "@/lib/deployments";
import { readExampleDeployment } from "@/lib/example-deployment";
import { deploymentInProgress } from "@/lib/in-progress";
import { requireSession } from "@/lib/require-session";
import "./overview.css";

const workspaceActions = [
  { href: "/projects", label: "New project", Icon: FolderPlus },
  { href: "/servers", label: "Add a server", Icon: Server },
  { href: "/applications", label: "New application", Icon: Boxes },
] as const;

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Overview — Enerthya Host",
};

export default async function OverviewPage() {
  const { session, requestHeaders } = await requireSession();
  const organizations = await getAuth().api.listOrganizations({ headers: requestHeaders });
  const active =
    organizations.find((org) => org.id === session.session.activeOrganizationId) ??
    organizations.at(0);

  const [deployments, example, role] = active
    ? await Promise.all([
        listDeployments(active.id, 5),
        readExampleDeployment(active.id),
        getMemberRole(getDb(), active.id, session.user.id),
      ])
    : ([[], null, null] as const);
  const canDeployExample = role !== null && roleAtLeast(role, "admin");
  const showExample = active && (example || (canDeployExample && deployments.length === 0));

  return (
    <div className="overview">
      <RefreshWhileWaiting
        waiting={deployments.some((deployment) => deploymentInProgress(deployment.status))}
        forMinutes={60}
      />
      <header className="overview__header">
        <h1>Overview</h1>
        <nav className="overview__actions" aria-label="Workspace actions">
          {workspaceActions.map(({ href, label, Icon }) => (
            <Button
              key={href}
              asChild
              variant={href === "/applications" && !showExample ? "default" : "outline"}
            >
              <Link href={href}>
                <Icon aria-hidden="true" />
                {label}
              </Link>
            </Button>
          ))}
        </nav>
      </header>

      {showExample ? (
        <ExampleDeployment
          key={active.id}
          organizationId={active.id}
          initial={example ? { ...example, createdAt: example.createdAt.toISOString() } : null}
          canDeploy={canDeployExample}
        />
      ) : null}

      <section className="machine" aria-labelledby="host-resources">
        <div className="machine__photo">
          {/* A plain image: the file is already the size it is shown at, and the
              panel does not need the image optimizer for one picture. */}
          {/* biome-ignore lint/performance/noImgElement: see above */}
          <img src="/images/machine.webp" alt="" width={1100} height={425} />
        </div>
        <div className="machine__data">
          <div className="section-head">
            <h2 className="section-head__title" id="host-resources">
              Host resources
            </h2>
            <span className="section-head__meta">Every 10s</span>
          </div>
          <HostMeters />
        </div>
      </section>

      <div className="overview__columns">
        <section aria-labelledby="recent-deployments">
          <div className="section-head">
            <h2 className="section-head__title" id="recent-deployments">
              Recent deployments
            </h2>
            <Link className="more" href="/deployments">
              All deployments
            </Link>
          </div>
          {deployments.length === 0 ? (
            <div className="empty">
              <strong>No deployments yet</strong>
              <p>Deploy an application to see its status here; open it for the log.</p>
            </div>
          ) : (
            <ul className="rows overview__records" aria-label="Recent deployment attempts">
              {deployments.map((deployment) => {
                const date = deployment.startedAt ?? deployment.createdAt;
                return (
                  <li key={deployment.id}>
                    <Link className="overview__record" href={`/deployments/${deployment.id}`}>
                      <span className="overview__record-info">
                        <strong>{deployment.applicationName}</strong>
                        <span className="deployment__meta">
                          {deployment.projectName} · {deployment.environmentSlug}
                        </span>
                      </span>
                      <time dateTime={date.toISOString()}>{formatDeploymentTimestamp(date)}</time>
                      <StatusDot status={deployment.status} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="host-history">
          <MetricHistory
            source="/api/host/metrics"
            heading={
              <h2 className="section-head__title" id="host-history">
                History
              </h2>
            }
          />
        </section>
      </div>

      {organizations.length > 1 ? (
        <section className="overview__organizations" aria-labelledby="overview-organizations">
          <h2 className="section-head__title" id="overview-organizations">
            Organizations
          </h2>
          <dl className="ledger">
            {organizations.map((org) => (
              <div className="ledger__row" key={org.id}>
                <dt>{org.name}</dt>
                <dd>{org.slug}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
    </div>
  );
}
