"use client";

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
