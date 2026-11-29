import { roleAtLeast } from "@enerthya/core/roles";
import { getDb, getMemberRole } from "@enerthya/db";
import { Button } from "@enerthya/ui/button";
import { Separator } from "@enerthya/ui/separator";
import { ArrowRight, Boxes, FolderPlus, Server } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ExampleDeployment } from "@/components/deployments/ExampleDeployment";
import { HostStats } from "@/components/shell/HostStats";
import { StatusDot } from "@/components/shell/StatusDot";
import { getAuth } from "@/lib/auth";
import { listDeployments } from "@/lib/deployments";
import { readExampleDeployment } from "@/lib/example-deployment";
import { requireSession } from "@/lib/require-session";
import "./overview.css";

const workspaceActions = [
  { href: "/applications", label: "New application", Icon: Boxes },
  { href: "/projects", label: "New project", Icon: FolderPlus },
  { href: "/servers", label: "Add a server", Icon: Server },
] as const;

function timestamp(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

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
      <header className="overview__header">
        <div className="overview__identity">
          <h1>{active?.name ?? "No organization yet."}</h1>
          <p>Signed in as {session.user.name}</p>
        </div>
        <nav className="overview__actions" aria-label="Workspace actions">
          {workspaceActions.map(({ href, label, Icon }) => (
            <Button
              key={href}
              asChild
              className="overview__button"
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
      <Separator className="overview__rule" />

      {showExample ? (
        <ExampleDeployment
          key={active.id}
          organizationId={active.id}
          initial={example ? { ...example, createdAt: example.createdAt.toISOString() } : null}
          canDeploy={canDeployExample}
        />
      ) : null}

      <div className="overview__grid">
        <section className="overview__panel" aria-labelledby="recent-deployments">
          <div className="overview__section-head">
            <h2 id="recent-deployments">Recent deployments</h2>
            <Button asChild className="overview__button" variant="ghost">
              <Link href="/deployments">
                All deployments <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </div>
          {deployments.length === 0 ? (
            <div className="overview__empty">
              <strong>No deployments yet</strong>
              <p>Deploy an application to see its status here; open it for the log.</p>
            </div>
          ) : (
            <ul className="overview__records" aria-label="Recent deployment attempts">
              {deployments.map((deployment) => {
                const date = deployment.startedAt ?? deployment.createdAt;
                return (
                  <li key={deployment.id}>
                    <Link
                      className="overview__record"
                      href={`/deployments#deployment-${deployment.id}`}
                    >
                      <span className="overview__record-info">
                        <strong>{deployment.applicationName}</strong>
                        <span className="deployment__meta">
                          {deployment.projectName} · {deployment.environmentSlug}
                        </span>
                        <time className="deployment__meta" dateTime={date.toISOString()}>
                          {timestamp(date)}
                        </time>
                      </span>
                      <span className="overview__record-state">
                        <StatusDot status={deployment.status} />
                        <ArrowRight size={14} aria-hidden="true" />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="overview__panel overview__host" aria-labelledby="host-resources">
          <div className="overview__section-head">
            <h2 id="host-resources">Host resources</h2>
            <span className="deployment__meta">Every 10s</span>
          </div>
          <HostStats />
        </section>
      </div>

      {organizations.length > 1 ? (
        <section className="overview__panel" aria-labelledby="overview-organizations">
          <div className="overview__section-head">
            <h2 id="overview-organizations">Organizations</h2>
          </div>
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
