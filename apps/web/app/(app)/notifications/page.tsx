import { NOTIFICATION_EVENTS, notificationEventLabel } from "@enerthya/core/notification-events";
import { roleAtLeast } from "@enerthya/core/roles";
import { Bell, Plus } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ChannelActions } from "@/components/notifications/ChannelActions";
import { ChannelEvents } from "@/components/notifications/ChannelEvents";
import { ChannelForm } from "@/components/notifications/ChannelForm";
import { PageHeader } from "@/components/shell/PageHeader";
import { FormDialog } from "@/components/ui/Dialog";
import { currentOrganization } from "@/lib/current-org";
import { listChannels } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Notifications — Enerthya Host",
};

export default async function NotificationsPage() {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const channels = await listChannels(context.organization.id);
  const canWrite = roleAtLeast(context.role, "admin");

  return (
    <>
      <PageHeader
        label="Notifications"
        title={channels.length === 1 ? "1 channel." : `${channels.length} channels.`}
        icon={<Bell size={22} strokeWidth={1.75} aria-hidden />}
      >
        Where a failed deployment, an application that stops, memory that runs out, a failed backup
        or a domain that stops working is reported. The destination is encrypted at rest and only
        the worker uses it.
      </PageHeader>

      {channels.length === 0 ? (
        <div className="empty">
          <Bell size={28} strokeWidth={1.5} aria-hidden />
          <strong className="label">Nothing is notified</strong>
          <p>
            {canWrite
              ? "Add a Discord webhook, an endpoint or an email address below."
              : "An admin can add channels here."}
          </p>
        </div>
      ) : (
        <ul className="projects">
          {channels.map((channel) => (
            <li className="project" key={channel.id}>
              <div className="project__id">
                <span className="project__name">{channel.name}</span>
                <span className="deployment__meta">
                  {channel.type} · {channel.events.map(notificationEventLabel).join(", ")}
                  {channel.enabled ? "" : " · disabled"}
                </span>
              </div>
              {canWrite ? (
                <div className="project__actions">
                  <ChannelEvents
                    id={channel.id}
                    name={channel.name}
                    events={NOTIFICATION_EVENTS.filter((event) => channel.events.includes(event))}
                  />
                  <ChannelActions id={channel.id} />
                </div>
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
                <Plus size={16} strokeWidth={1.75} aria-hidden />
                Add a channel
              </button>
            }
            title="Add a channel"
            description="Where the worker sends the events this channel is subscribed to: Discord, a webhook or email."
          >
            <ChannelForm />
          </FormDialog>
        </div>
      ) : null}
    </>
  );
}
