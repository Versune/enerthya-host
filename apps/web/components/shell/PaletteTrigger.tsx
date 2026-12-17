"use client";

import { Search } from "lucide-react";
import { useEffect, useState } from "react";

/** Visible affordance for the palette; Ctrl+K and ⌘K still work anywhere. */
export function PaletteTrigger() {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  return (
    <button
      type="button"
      className="sidebar__search"
      aria-label="Search the panel"
      data-hydrated={hydrated ? "true" : undefined}
      onClick={() => window.dispatchEvent(new Event("enerthya:palette"))}
    >
      <Search size={15} strokeWidth={1.75} aria-hidden />
      <span>Search</span>
      <kbd>Ctrl K</kbd>
    </button>
  );
}
