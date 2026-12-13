"use client";

import { ErrorFrame } from "@/components/errors/ErrorFrame";
import { FailureMessage } from "@/components/errors/FailureMessage";

/**
 * Failures outside a dashboard page: signing in, and the dashboard's own frame,
 * which reads the session first and is what fails when the database is down.
 */
export default function PanelError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorFrame>
      <FailureMessage error={error} retry={retry} />
    </ErrorFrame>
  );
}
