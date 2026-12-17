"use client";

import { HostStats } from "@/components/shell/HostStats";
import { FormDialog } from "@/components/ui/Dialog";

/** A remote server's CPU, memory, disk and uptime, read over SSH only while open. */
export function ServerStats({ id, name }: { id: string; name: string }) {
  return (
    <FormDialog
      wide
      trigger={
        <button className="btn btn--quiet" type="button">
          Host usage
        </button>
      }
      title={`Host usage · ${name}`}
      description="CPU, memory, disk and uptime, read over SSH every ten seconds while this screen is open."
    >
      <HostStats server={id} />
    </FormDialog>
  );
}
