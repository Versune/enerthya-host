"use client";

import { Mail, Send } from "lucide-react";
import { useId, useState } from "react";
import { firstIssue, forgotPasswordSchema } from "@/lib/validation/auth";

/**
 * Requests a reset link. The server answers the same way whether or not the
 * address has an account, so this form does not reveal which ones exist.
 */
export function ForgotPasswordForm() {
  const ids = { email: useId() };
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError(firstIssue(parsed.error));
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/request-password-reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: parsed.data.email }),
      });
      if (!response.ok) {
        setError("The request did not go through. Try again.");
        return;
      }
      setSent(true);
    } catch {
      setError("The request did not go through. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (sent) {
    return (
      <p className="status" role="status">
        <strong>Check your inbox.</strong> If that address has an account, a reset link is on its
        way. The link expires, so request a new one if it does not arrive.
      </p>
    );
  }

  return (
    <form className="form" noValidate onSubmit={onSubmit}>
      <div className="field">
        <label className="field__label" htmlFor={ids.email}>
          <Mail size={13} strokeWidth={1.75} aria-hidden />
          Email
        </label>
        <input
          className="field__input"
          id={ids.email}
          name="email"
          type="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>

      <div className="form__actions">
        <button className="btn" type="submit" disabled={submitting}>
          <Send size={16} strokeWidth={1.75} aria-hidden />
          {submitting ? "Sending…" : "Send reset link"}
        </button>
        <a className="link" href="/sign-in">
          Back to sign in
        </a>
      </div>

      {error ? (
        <p className="status" role="alert">
          <strong>The panel refused the request.</strong>
          {error}
        </p>
      ) : null}
    </form>
  );
}
