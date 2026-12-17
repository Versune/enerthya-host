import { roleAtLeast } from "@enerthya/core/roles";
import { formatDistanceToNow } from "date-fns";
import { KeyRound, Plus } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccessKeyForm } from "@/components/access-keys/AccessKeyForm";
import { CopyButton } from "@/components/access-keys/CopyButton";
import { RemoveAccessKey } from "@/components/access-keys/RemoveAccessKey";
import { PageHeader } from "@/components/shell/PageHeader";
import { FormDialog } from "@/components/ui/Dialog";
import { assistantAddress, isExposedAddress, listAccessKeys } from "@/lib/access-keys";
import { currentOrganization } from "@/lib/current-org";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Access keys — Enerthya Host",
};

export default async function AccessKeysPage() {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const canWrite = roleAtLeast(context.role, "admin");
  const keys = canWrite ? await listAccessKeys(context.organization.id) : [];
  const address = assistantAddress();
  const now = new Date();

  return (
    <>
      <PageHeader
        label="Access keys"
        title={canWrite ? (keys.length === 1 ? "1 key." : `${keys.length} keys.`) : "Access keys."}
        icon={<KeyRound size={22} strokeWidth={1.75} aria-hidden />}
      >
        A key lets an AI assistant read {context.organization.name} through MCP: applications,
        deployments, logs, domains and backups. If you allow it, that key can also deploy and roll
        back. No key deletes, changes a setting or gets the value of a variable or a database
        password.
      </PageHeader>

      {canWrite ? (
        <dl className="hook page__card">
          <dt className="label">MCP address</dt>
          <dd className="hook__value hook__value--copy">
            <code>{address}</code>
            <CopyButton text={address} label="Copy the MCP address" />
          </dd>
        </dl>
      ) : null}

      {canWrite && isExposedAddress(address) ? (
        <p className="status">
          <strong>This address is not encrypted.</strong>
          Over http the key can be read by anyone on the way. Serve the panel over https, or use the
          key only from a network you trust.
        </p>
      ) : null}

      {keys.length === 0 ? (
        <div className="empty">
          <KeyRound size={28} strokeWidth={1.5} aria-hidden />
          <strong className="label">
            {canWrite ? "No assistant can read this" : "Managed by admins"}
          </strong>
          <p>
            {canWrite
              ? "Create a key below and give it to the assistant you use."
              : "Owners and admins create and remove the keys of this organization."}
          </p>
        </div>
      ) : (
        <ul className="projects">
          {keys.map((key) => {
            const expired = key.expiresAt <= now;
            const distance = formatDistanceToNow(key.expiresAt, { addSuffix: true });
            return (
              <li className="project" key={key.id}>
                <div className="project__id">
                  <span className="project__name">{key.name}</span>
                  <span className="deployment__meta">
                    ends in {key.hint} · created by {key.createdBy} ·{" "}
                    {key.lastUsedAt
                      ? `used ${formatDistanceToNow(key.lastUsedAt, { addSuffix: true })}`
                      : "never used"}
                  </span>
                </div>
                <span className="project__actions">
                  <span className="env-chip">{key.canDeploy ? "can deploy" : "read-only"}</span>
                  <span className="status-dot" data-state={expired ? "failed" : "active"}>
                    <span className="status-dot__dot" aria-hidden />
                    {expired ? `expired ${distance}` : `expires ${distance}`}
                  </span>
                </span>
                <RemoveAccessKey id={key.id} name={key.name} />
              </li>
            );
          })}
        </ul>
      )}

      {canWrite ? (
        <div className="add-project">
          <FormDialog
            trigger={
              <button className="btn btn--quiet" type="button">
                <Plus size={16} strokeWidth={1.75} aria-hidden />
                Create a key
              </button>
            }
            title="Create a key"
            description="An MCP access key for an assistant. The key is shown once, stored as a hash, and always expires."
          >
            <AccessKeyForm address={address} />
          </FormDialog>
        </div>
      ) : null}
    </>
  );
}
