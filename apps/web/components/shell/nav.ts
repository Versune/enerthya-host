import {
  Bell,
  Boxes,
  Database,
  FolderKanban,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LayoutTemplate,
  type LucideIcon,
  Rocket,
  ScrollText,
  Server,
  ShieldCheck,
  Users,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Operate",
    items: [
      { href: "/", label: "Overview", icon: LayoutDashboard },
      { href: "/applications", label: "Applications", icon: Boxes },
      { href: "/deployments", label: "Deployments", icon: Rocket },
      { href: "/logs", label: "Logs", icon: ScrollText },
      { href: "/templates", label: "Templates", icon: LayoutTemplate },
    ],
  },
  {
    label: "Infrastructure",
    items: [
      { href: "/servers", label: "Servers", icon: Server },
      { href: "/projects", label: "Projects", icon: FolderKanban },
      { href: "/databases", label: "Databases", icon: Database },
      { href: "/storage", label: "Storage", icon: HardDrive },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/notifications", label: "Notifications", icon: Bell },
      { href: "/members", label: "Members", icon: Users },
      { href: "/access-keys", label: "Access keys", icon: KeyRound },
    ],
  },
];

export const OWNER_ITEM: NavItem = {
  href: "/panel-backup",
  label: "Panel backup",
  icon: ShieldCheck,
};

export function sectionFor(pathname: string): string {
  if (pathname.startsWith(OWNER_ITEM.href)) return OWNER_ITEM.label;
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
      if (active) return item.label;
    }
  }
  return "Overview";
}
