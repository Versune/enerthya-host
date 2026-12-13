"use client";

import { useEffect, useRef, useState } from "react";
import { DotCode } from "./DotCode";

type Services = "checking" | "ready" | "unavailable";

const CHECK_MS = 5_000;

const MESSAGE: Record<Services, { title: string; detail: string }> = {
  checking: {
    title: "This page could not load.",
    detail: "Checking whether the panel's database and queue answer.",
  },
  unavailable: {
    title: "The panel lost its database or its queue.",
    detail:
      "Your applications do not depend on either: they keep running and their domains keep answering. Check the postgres and redis containers of this install. This page comes back by itself when both answer.",
  },
  ready: {
    title: "This page could not load.",
    detail:
      "The database and the queue answer, so the problem is in the page itself. Try again; if it repeats, look for the reference below in the panel's log.",
  },
};

/** What `/api/ready` says. A panel that does not answer at all is not ready. */
async function askServices(): Promise<Services> {
  try {
    const response = await fetch("/api/ready", {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok ? "ready" : "unavailable";
  } catch {
    return "unavailable";
  }
}

/**
 * Explains a page that failed. The error itself never reaches the browser, so
 * this asks the one question that separates the two usual causes, and retries
 * once the services are back.
 */
export function FailureMessage({ error, retry }: { error: unknown; retry: () => void }) {
  const [services, setServices] = useState<Services>("checking");
  const retryRef = useRef(retry);
  retryRef.current = retry;
  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;

  useEffect(() => {
    // When the document itself failed, React writes it again without running
    // the script that applies the stored theme before the first paint.
    try {
      const theme = localStorage.getItem("theme");
      if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
    } catch {
      // Storage is blocked; the light scheme stays.
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wasDown = false;
    const check = async () => {
      const answer = await askServices();
      if (stopped) return;
      setServices(answer);
      // Only a recovery retries: a page that fails with everything up would
      // otherwise reload for ever.
      if (answer === "ready") {
        if (wasDown) retryRef.current();
        return;
      }
      wasDown = true;
      timer = setTimeout(check, CHECK_MS);
    };
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  const { title, detail } = MESSAGE[services];
  return (
    <section className="error-message" role="alert">
      <title>Not available — Enerthya Host</title>
      <DotCode code={services === "unavailable" ? "503" : "500"} />
      <h1 className="error-message__title">{title}</h1>
      <p className="error-message__detail">{detail}</p>
      <div className="error-message__actions">
        <button className="btn" type="button" onClick={() => retry()}>
          Try again
        </button>
      </div>
      {digest ? <p className="error-message__reference">reference {digest}</p> : null}
    </section>
  );
}
