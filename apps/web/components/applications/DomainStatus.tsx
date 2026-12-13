"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { StatusDot } from "@/components/shell/StatusDot";

type Domain = {
  status: "pending" | "active" | "failed";
  statusDetail: string | null;
  certificateExpiresAt: Date | null;
  lastCheckedAt: Date | null;
};

const LABELS = { pending: "Waiting", active: "Active", failed: "Needs attention" } as const;

const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function DomainStatus({ domain }: { domain: Domain }) {
  return (
    <>
      <StatusDot status={domain.status} label={LABELS[domain.status]} />
      {domain.statusDetail || !domain.lastCheckedAt ? (
        <span className="domain__detail">
          {domain.statusDetail ??
            "Not checked yet. The worker checks a new domain within a minute."}
        </span>
      ) : null}
      {domain.lastCheckedAt ? (
        <span className="deployment__meta">
          {domain.certificateExpiresAt
            ? `Certificate valid until ${date.format(domain.certificateExpiresAt)} · `
            : ""}
          checked {dateTime.format(domain.lastCheckedAt)} UTC
        </span>
      ) : null}
    </>
  );
}

/** Reloads the page's data while a domain is on its way, for five minutes. */
export function RefreshWhileWaiting({ waiting }: { waiting: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!waiting) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > 5 * 60_000) clearInterval(timer);
      else router.refresh();
    }, 5_000);
    return () => clearInterval(timer);
  }, [waiting, router]);
  return null;
}
