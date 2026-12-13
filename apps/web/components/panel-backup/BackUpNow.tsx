"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export function BackUpNow({ inProgress }: { inProgress: boolean }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!inProgress) return;
    const timer = setInterval(() => router.refresh(), 3_000);
    return () => clearInterval(timer);
  }, [inProgress, router]);

  const ask = async () => {
    setAsking(true);
    setError(null);
    try {
      const response = await fetch("/api/panel-backups", { method: "POST" });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? `The panel answered ${response.status}.`);
      }
      router.refresh();
    } catch {
      setError("The panel could not be reached.");
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="panel-backup__ask">
      <button className="btn" type="button" onClick={ask} disabled={asking || inProgress}>
        {asking || inProgress ? "Backing up…" : "Back up now"}
      </button>
      {error ? (
        <span className="server__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
