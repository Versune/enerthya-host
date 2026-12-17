"use client";

import { Download } from "lucide-react";
import { useEffect, useState } from "react";

type PanelUpdate = { current: string; latest: string };

export function UpdateBanner() {
  const [update, setUpdate] = useState<PanelUpdate | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/panel-update", {
      cache: "no-store",
      headers: { accept: "application/json" },
    })
      .then(async (response) => {
        if (!response.ok) return null;
        const body = (await response.json().catch(() => null)) as { update?: unknown } | null;
        const candidate = body?.update;
        if (
          candidate &&
          typeof candidate === "object" &&
          "current" in candidate &&
          "latest" in candidate &&
          typeof candidate.current === "string" &&
          typeof candidate.latest === "string"
        ) {
          return { current: candidate.current, latest: candidate.latest };
        }
        return null;
      })
      .then((next) => {
        if (!cancelled && next) setUpdate(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!update) return null;

  return (
    <aside className="update-banner" role="status" aria-label="Panel update available">
      <span className="update-banner__icon" aria-hidden="true">
        <Download size={16} strokeWidth={1.75} />
      </span>
      <div className="update-banner__body">
        <p>
          <strong>Enerthya Host {update.latest} is available.</strong> This panel is running{" "}
          {update.current}. Re-run the installer on the host to update:
        </p>
        <code>curl -fsSL https://cdn.enerthya.website/install.sh | sudo bash</code>
      </div>
    </aside>
  );
}
