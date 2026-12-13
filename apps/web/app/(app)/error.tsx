"use client";

import { FailureMessage } from "@/components/errors/FailureMessage";

/**
 * A dashboard page that failed, inside the dashboard so the navigation stays
 * usable. The raw error never reaches the browser, only the reference Next
 * already logged.
 */
export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  return <FailureMessage error={error} retry={retry} />;
}
