"use client";

import { useState } from "react";
import { HostStats } from "@/components/shell/HostStats";

/** A remote server's CPU, memory, disk and uptime, read over SSH only while open. */
export function ServerStats({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="server__stats" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="btn btn--quiet">Host usage</summary>
      {open ? <HostStats server={id} /> : null}
    </details>
  );
}
