"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@enerthya/ui/dropdown-menu";
import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth-client";

export function UserMenu({ name, email }: { name: string; email: string }) {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="user-menu__trigger"
        data-hydrated={hydrated ? "true" : undefined}
      >
        <span className="user-menu__who">{name}</span>
        {name === email ? null : <span className="user-menu__email">{email}</span>}
        <span className="sr-only">Account menu</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="menu" align="start" sideOffset={8}>
        <DropdownMenuLabel className="menu__identity">
          <span className="menu__name">{name}</span>
          <span className="menu__email">{email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="menu__rule" />
        <DropdownMenuItem
          className="menu__item"
          onSelect={async () => {
            await authClient.signOut();
            window.location.assign("/sign-in");
          }}
        >
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
