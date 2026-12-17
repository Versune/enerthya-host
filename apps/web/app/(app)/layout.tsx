import { getDb, isInstallOwner } from "@enerthya/db";
import type { ReactNode } from "react";
import "../shell.css";
import { CommandPalette } from "@/components/shell/CommandPalette";
import { Sidebar } from "@/components/shell/Sidebar";
import { SmoothScroll } from "@/components/shell/SmoothScroll";
import { Topbar } from "@/components/shell/Topbar";
import { UpdateBanner } from "@/components/shell/UpdateBanner";
import { getAuth } from "@/lib/auth";
import { requireSession } from "@/lib/require-session";
import { Providers } from "../providers";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { session, requestHeaders } = await requireSession();
  const organizations = await getAuth().api.listOrganizations({ headers: requestHeaders });
  const active =
    organizations.find((org) => org.id === session.session.activeOrganizationId) ??
    organizations[0];
  const installOwner = await isInstallOwner(getDb(), session.user.id);

  return (
    <Providers>
      <SmoothScroll>
        <div className="shell">
          <Sidebar
            installOwner={installOwner}
            user={{ name: session.user.name ?? session.user.email, email: session.user.email }}
          />
          <div className="shell__main">
            <Topbar organization={active?.name ?? "No organization"} />
            <main className="page" id="main">
              {installOwner ? <UpdateBanner /> : null}
              {children}
            </main>
          </div>
          <CommandPalette installOwner={installOwner} />
        </div>
      </SmoothScroll>
    </Providers>
  );
}
