"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function StorageProviderActions({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  return (
    <button
      className="btn btn--quiet"
      type="button"
      disabled={pending}
      onClick={async () => {
        if (!window.confirm(`Remove the storage provider "${name}"?`)) return;
        setPending(true);
        try {
          const response = await fetch(`/api/storage-providers/${id}`, { method: "DELETE" });
          if (response.ok) router.refresh();
        } finally {
          setPending(false);
        }
      }}
    >
      {pending ? "Removing…" : "Remove"}
    </button>
  );
}
