"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Action = "test" | "delete" | "forget" | "domains";

export function ServerActions({
  id,
  isLocal,
  hasHostKey,
  servesDomains,
}: {
  id: string;
  isLocal: boolean;
  hasHostKey: boolean;
  servesDomains: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: Action) => {
    // It starts a program on that machine and takes two of its ports.
    if (
      action === "domains" &&
      !servesDomains &&
      !window.confirm(
        "Serve domains from this server? The panel starts a Caddy container there, which takes ports 80 and 443.",
      )
    )
      return;
    setPending(action);
    setError(null);
    try {
      const request =
        action === "test"
          ? { url: `/api/servers/${id}/test`, method: "POST" }
          : action === "delete"
            ? { url: `/api/servers/${id}`, method: "DELETE" }
            : action === "domains"
              ? {
                  url: `/api/servers/${id}/domains`,
                  method: "PUT",
                  body: JSON.stringify({ enabled: !servesDomains }),
                }
              : { url: `/api/servers/${id}/host-key`, method: "DELETE" };

      const response = await fetch(request.url, {
        method: request.method,
        ...("body" in request
          ? { body: request.body, headers: { "content-type": "application/json" } }
          : {}),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };

      if (!response.ok) {
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      if (body.error) setError(body.error);
      router.refresh();
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="server__actions">
      <button
        className="btn btn--quiet"
        type="button"
        disabled={pending !== null}
        onClick={() => run("test")}
      >
        {pending === "test" ? "Testing…" : isLocal ? "Check runtime" : "Test"}
      </button>
      {isLocal ? null : (
        <button
          className="btn btn--quiet"
          type="button"
          disabled={pending !== null}
          onClick={() => run("domains")}
        >
          {pending === "domains"
            ? "Saving…"
            : servesDomains
              ? "Stop serving domains"
              : "Serve domains"}
        </button>
      )}
      {hasHostKey ? (
        <button
          className="btn btn--quiet"
          type="button"
          disabled={pending !== null}
          onClick={() => run("forget")}
        >
          {pending === "forget" ? "Forgetting…" : "Forget key"}
        </button>
      ) : null}
      {/* The local host is the machine this panel runs on: it is not a row the
          operator can drop, so the control is not drawn for it. */}
      {isLocal ? null : (
        <button
          className="btn btn--quiet"
          type="button"
          disabled={pending !== null}
          onClick={() => run("delete")}
        >
          {pending === "delete" ? "Removing…" : "Remove"}
        </button>
      )}
      {error ? (
        <span className="server__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
