"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Brand } from "@/components/Brand";
import { NAV_GROUPS, OWNER_ITEM } from "@/components/shell/nav";
import { PaletteTrigger } from "@/components/shell/PaletteTrigger";
import { UserMenu } from "@/components/shell/UserMenu";
import { ThemeToggle } from "@/components/ThemeToggle";

export function Sidebar({
  installOwner,
  user,
}: {
  installOwner: boolean;
  user: { name: string; email: string };
}) {
  const pathname = usePathname();
  const groups = NAV_GROUPS.map((group) =>
    group.label === "Account" && installOwner
      ? { ...group, items: [...group.items, OWNER_ITEM] }
      : group,
  );

  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <Brand />
      </div>
      <PaletteTrigger />
      <nav className="sidebar__nav" aria-label="Dashboard">
        {groups.map((group) => (
          <div className="sidebar__group" key={group.label}>
            <span className="label">{group.label}</span>
            <ul>
              {group.items.map((item) => {
                const active =
                  item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      className="nav-item"
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                    >
                      <span className="nav-item__glyph">
                        <item.icon
                          className="nav-item__icon"
                          size={15}
                          strokeWidth={1.75}
                          aria-hidden
                        />
                      </span>
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="sidebar__foot">
        <UserMenu name={user.name} email={user.email} />
        <ThemeToggle />
      </div>
    </aside>
  );
}
