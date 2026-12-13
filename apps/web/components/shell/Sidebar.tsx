"use client";

import {
  Bell,
  Boxes,
  Database,
  FolderKanban,
  KeyRound,
  LayoutDashboard,
  LayoutTemplate,
  Rocket,
  Server,
  ShieldCheck,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Brand } from "@/components/Brand";

export const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/servers", label: "Servers", icon: Server },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/applications", label: "Applications", icon: Boxes },
  { href: "/templates", label: "Templates", icon: LayoutTemplate },
  { href: "/deployments", label: "Deployments", icon: Rocket },
  { href: "/databases", label: "Databases", icon: Database },
  { href: "/notifications", label: "Notifications", icon: Bell },
  { href: "/members", label: "Members", icon: Users },
  { href: "/access-keys", label: "Access keys", icon: KeyRound },
] as const;

/** Only the account that claimed the install: the copy holds every organization. */
const OWNER_ITEM = { href: "/panel-backup", label: "Panel backup", icon: ShieldCheck } as const;

export function Sidebar({ installOwner }: { installOwner: boolean }) {
  const pathname = usePathname();
  const items = installOwner ? [...NAV_ITEMS, OWNER_ITEM] : NAV_ITEMS;

  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <Brand />
      </div>

      <nav className="sidebar__nav" aria-label="Dashboard">
        <span className="label">Workspace</span>
        <ul>
          {items.map((item) => {
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <li key={item.href}>
                <Link
                  className="nav-item"
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                >
                  <item.icon className="nav-item__icon" size={16} strokeWidth={1.6} aria-hidden />
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <p className="sidebar__foot">Enerthya Host · self-hosted</p>
    </aside>
  );
}
