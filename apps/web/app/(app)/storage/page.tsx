import { roleAtLeast } from "@enerthya/core/roles";
import { HardDrive, Plus } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/shell/PageHeader";
import { StorageProviderActions } from "@/components/storage/StorageProviderActions";
import { StorageProviderForm } from "@/components/storage/StorageProviderForm";
import { FormDialog } from "@/components/ui/Dialog";
import { currentOrganization } from "@/lib/current-org";
import { listStorageProviders } from "@/lib/storage-providers";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Storage — Enerthya Host",
};

export default async function StoragePage() {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const providers = await listStorageProviders(context.organization.id);
  const canWrite = roleAtLeast(context.role, "admin");

  return (
    <>
      <PageHeader
        label="Storage"
        title={providers.length === 1 ? "1 provider." : `${providers.length} providers.`}
        icon={<HardDrive size={22} strokeWidth={1.75} aria-hidden />}
      >
        S3-compatible buckets that hold your verified backups. The oldest provider is the active
        destination; when none is configured the bucket in the install&apos;s environment is used
        instead. Keys are encrypted at rest and never shown again.
      </PageHeader>

      {providers.length === 0 ? (
        <div className="empty">
          <HardDrive size={28} strokeWidth={1.5} aria-hidden />
          <strong className="label">No storage provider</strong>
          <p>
            {canWrite
              ? "Add an S3-compatible bucket below, or configure ENERTHYA_S3_* in the install."
              : "An admin can add a backup destination here."}
          </p>
        </div>
      ) : (
        <ul className="projects">
          {providers.map((provider) => (
            <li className="project" key={provider.id}>
              <div className="project__id">
                <span className="project__name">{provider.name}</span>
                <span className="deployment__meta">
                  {provider.bucket} · {provider.endpoint} · {provider.region}
                </span>
              </div>
              {canWrite ? (
                <div className="project__actions">
                  <StorageProviderActions id={provider.id} name={provider.name} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {canWrite ? (
        <div className="add-project">
          <FormDialog
            wide
            trigger={
              <button className="btn btn--quiet" type="button">
                <Plus size={16} strokeWidth={1.75} aria-hidden />
                Add a storage provider
              </button>
            }
            title="Add a storage provider"
            description="An S3-compatible destination for backups. The keys are stored encrypted and never returned by the panel."
          >
            <StorageProviderForm />
          </FormDialog>
        </div>
      ) : null}
    </>
  );
}
