import { roleAtLeast } from "@enerthya/core/roles";
import { getDb, listMemberCanDeploy } from "@enerthya/db";
import { Users } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MembersManager } from "@/components/members/MembersManager";
import { PageHeader } from "@/components/shell/PageHeader";
import { currentOrganization } from "@/lib/current-org";
import { invitationLink, organizationView } from "@/lib/members";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Members — Enerthya Host",
};

export default async function MembersPage() {
  const context = await currentOrganization();
  if (!context) redirect("/sign-in");

  const view = await organizationView(context.organization.id);
  const canWrite = roleAtLeast(context.role, "admin");

  const deployFlags = await listMemberCanDeploy(getDb(), context.organization.id);

  return (
    <>
      <PageHeader
        label="Members"
        title={context.organization.name}
        icon={<Users size={22} strokeWidth={1.75} aria-hidden />}
      >
        Who can see and change this organization. Owners and admins invite, change roles and remove
        members; the invitation email goes out through the install's relay.
      </PageHeader>

      <MembersManager
        members={(view.members ?? []).map((member) => ({
          ...member,
          canDeploy: deployFlags.get(member.id) ?? false,
        }))}
        invitations={(canWrite ? (view.invitations ?? []) : [])
          .filter((invitation) => invitation.status === "pending")
          .map((invitation) => ({ ...invitation, link: invitationLink(invitation.id) }))}
        canWrite={canWrite}
        currentUserId={context.session?.user.id ?? ""}
      />
    </>
  );
}
