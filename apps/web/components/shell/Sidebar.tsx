"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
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
  // Only a narrow screen folds the navigation away; the CSS ignores this state
  // once the sidebar has a column of its own.
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const groups = NAV_GROUPS.map((group) =>
    group.label === "Account" && installOwner
      ? { ...group, items: [...group.items, OWNER_ITEM] }
      : group,
  );

  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      // A menu or a dialog opened from here takes its own Escape first.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open]);

  return (
    <aside className="sidebar">
      <div className="sidebar__inner">
        <div className="sidebar__bar">
          <Brand />
          <button
            ref={toggle}
            type="button"
            className="sidebar__toggle"
            aria-expanded={open}
            aria-controls="sidebar-body"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Close" : "Menu"}
          </button>
        </div>
        <div className="sidebar__body" id="sidebar-body" data-open={open}>
          <PaletteTrigger />
          <nav className="sidebar__nav" aria-label="Dashboard">
            {groups.map((group) => (
              <div className="sidebar__group" key={group.label}>
                <h2>{group.label}</h2>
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
                          onClick={() => setOpen(false)}
                        >
                          <item.icon
                            className="nav-item__icon"
                            size={18}
                            strokeWidth={1.75}
                            aria-hidden
                          />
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
        </div>
      </div>
    </aside>
  );
}
