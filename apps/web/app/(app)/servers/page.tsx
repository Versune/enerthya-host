import { roleAtLeast } from "@enerthya/core/roles";
import { formatDistanceToNow } from "date-fns";
import { Plus, Server } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ServerActions } from "@/components/servers/ServerActions";
import { ServerForm } from "@/components/servers/ServerForm";
import { ServerStats } from "@/components/servers/ServerStats";
import { PageHeader } from "@/components/shell/PageHeader";
import { RefreshWhileWaiting } from "@/components/shell/RefreshWhileWaiting";
import { FormDialog } from "@/components/ui/Dialog";
import { currentOrganization } from "@/lib/current-org";
import { ensureLocalServer, listServers, type ServerRow } from "@/lib/servers";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Servers — Enerthya Host",
};

const STATUS_LABEL = {
  ready: "ready",
  pending: "not tested",
  unreachable: "unreachable",
} as const;

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

/**
 * `docker --version` prints the client's version whether or not the daemon is
 * running, so the row names the daemon only when the probe heard from it.
 */
function runtimeLabel(server: ServerRow): string {
  if (!server.runtime) return "no runtime";
  if (!server.dockerVersion) return `${server.runtime}, no daemon`;
  return `${server.runtime} ${server.dockerVersion}`;
}

/** What the proxy of a remote server is doing, or null when it has none. */
function proxyNote(server: ServerRow): string | null {
  if (server.isLocal) return null;
  if (!server.servesDomains) {
    return server.proxyInstalled
      ? "Removing its proxy. This waits until the server answers."
      : null;
  }
  if (server.proxyError) return null;
  return server.proxySeenAt ? "Serves domains." : "Starting its proxy…";
}

export default async function ServersPage() {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  await ensureLocalServer(context.organization.id);
  const servers = await listServers(context.organization.id);
  // A member reads the list; every control on this page reaches a route that
  // now refuses a member, so they are not drawn for one.
  const canWrite = roleAtLeast(context.role, "admin");

  return (
    <>
      <PageHeader
        label="Servers"
        title={servers.length === 1 ? "1 server." : `${servers.length} servers.`}
        icon={<Server size={22} strokeWidth={1.75} aria-hidden />}
      >
        A server is a machine this install can reach over SSH. The local host is always first; add
        remote machines with a key, then test the connection before anything is deployed there. A
        test checks that the container daemon answers, not only that SSH does.
      </PageHeader>

      <RefreshWhileWaiting
        waiting={servers.some(
          (server) =>
            !server.proxyError &&
            (server.servesDomains ? !server.proxySeenAt : server.proxyInstalled),
        )}
      />

      <ul className="servers">
        {servers.map((server) => (
          <li className="server" key={server.id}>
            <div className="server__id">
              <Link className="server__name" href={`/servers/${server.id}`}>
                {server.name}
              </Link>
              <span className="server__addr">
                {server.username}@{server.host}:{server.port}
              </span>
              {server.lastProbeError ? (
                <span className="server__error">{server.lastProbeError}</span>
              ) : null}
              {server.proxyError ? (
                <span className="server__error">Domains: {server.proxyError}</span>
              ) : null}
              {proxyNote(server) ? <span className="server__note">{proxyNote(server)}</span> : null}
              <span className="server__note">
                {server.lastProbeAt ? (
                  <time
                    dateTime={server.lastProbeAt.toISOString()}
                    title={`${dateTime.format(server.lastProbeAt)} UTC`}
                  >
                    probed {formatDistanceToNow(server.lastProbeAt, { addSuffix: true })}
                  </time>
                ) : (
                  "never probed"
                )}
              </span>
            </div>
            <div className="server__meta">
              <span className={`status-dot status-dot--${server.status}`} aria-hidden="true" />
              <span className="server__state">{STATUS_LABEL[server.status]}</span>
              <span className="server__runtime">{runtimeLabel(server)}</span>
              <span
                className="server__socket"
                title={server.socketPath ?? "The probe found no daemon socket"}
              >
                {server.socketPath ?? "no socket"}
              </span>
              {!server.isLocal ? (
                <span
                  className="server__fingerprint"
                  title={server.hostKeyFingerprint ?? "Pinned on the first successful test"}
                >
                  {server.hostKeyFingerprint
                    ? `key ${server.hostKeyFingerprint.slice(0, 18)}…`
                    : "host key not pinned"}
                </span>
              ) : null}
            </div>
            {canWrite ? (
              <ServerActions
                id={server.id}
                isLocal={server.isLocal}
                hasHostKey={Boolean(server.hostKeyFingerprint)}
                servesDomains={server.servesDomains}
              />
            ) : null}
            {!server.isLocal && server.status === "ready" ? (
              <div className="server__stats">
                <ServerStats id={server.id} name={server.name} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>

      {canWrite ? (
        <div className="add-server">
          <FormDialog
            wide
            trigger={
              <button className="btn btn--quiet" type="button">
                <Plus size={16} strokeWidth={1.75} aria-hidden />
                Add a server
              </button>
            }
            title="Add a server"
            description="A remote host is reached over SSH with the private key; it is stored encrypted and the host key is pinned on the first successful test."
          >
            <ServerForm />
          </FormDialog>
        </div>
      ) : null}
    </>
  );
}
