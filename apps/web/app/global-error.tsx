"use client";

import "./globals.css";
import "./panel.css";
import { ErrorFrame } from "@/components/errors/ErrorFrame";
import { FailureMessage } from "@/components/errors/FailureMessage";

/** Replaces the root layout when that is what failed, so it brings its own document. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" data-theme="light">
      <body>
        <ErrorFrame>
          <FailureMessage error={error} retry={retry} />
        </ErrorFrame>
      </body>
    </html>
  );
}
