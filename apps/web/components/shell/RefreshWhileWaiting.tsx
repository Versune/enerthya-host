"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Reloads the page's data while the worker is still changing it, and once more
 * after it finishes: the last lines of a log land just after the final status.
 * It stops after `forMinutes`, so a job no worker picks up does not poll forever.
 */
export function RefreshWhileWaiting({
  waiting,
  everyMs = 5_000,
  forMinutes = 5,
}: {
  waiting: boolean;
  everyMs?: number;
  forMinutes?: number;
}) {
  const router = useRouter();
  const wasWaiting = useRef(false);

  useEffect(() => {
    if (!waiting) {
      if (!wasWaiting.current) return;
      wasWaiting.current = false;
      const last = setTimeout(() => router.refresh(), everyMs);
      return () => clearTimeout(last);
    }
    wasWaiting.current = true;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > forMinutes * 60_000) clearInterval(timer);
      else if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [waiting, everyMs, forMinutes, router]);

  return null;
}
