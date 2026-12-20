"use client";

import { KeyRound } from "lucide-react";
import { useId, useState } from "react";
import { firstIssue, resetPasswordSchema } from "@/lib/validation/auth";

export function ResetPasswordForm({ token }: { token: string }) {
  const ids = { password: useId(), confirm: useId() };
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    if (password !== confirm) {
      setError("The two entries do not match.");
      return;
    }
    const parsed = resetPasswordSchema.safeParse({ token, password });
    if (!parsed.success) {
      setError(firstIssue(parsed.error));
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ newPassword: parsed.data.password, token: parsed.data.token }),
      });
      if (!response.ok) {
        setError("This link is invalid or has expired. Request a new one.");
        return;
      }
      setDone(true);
    } catch {
      setError("The request did not go through. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <p className="status" role="status">
        <strong>Password updated.</strong> Sign in with the new one.
      </p>
    );
  }

  return (
    <form className="form" noValidate onSubmit={onSubmit}>
      <div className="field">
        <label className="field__label" htmlFor={ids.password}>
          <KeyRound size={13} strokeWidth={1.75} aria-hidden />
          New password
        </label>
        <input
          className="field__input"
          id={ids.password}
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor={ids.confirm}>
          Repeat it
        </label>
        <input
          className="field__input"
          id={ids.confirm}
          name="confirm"
          type="password"
          autoComplete="new-password"
          minLength={12}
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
        />
      </div>

      <div className="form__actions">
        <button className="btn" type="submit" disabled={submitting}>
          {submitting ? "Saving…" : "Update password"}
        </button>
        <a className="link" href="/forgot-password">
          Use a different link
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
