"use client";

import { Lock, LogIn, Mail } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { firstIssue, signInSchema } from "@/lib/validation/auth";

export function SignInForm({ next }: { next?: string }) {
  const ids = { email: useId(), password: useId() };
  const passwordField = useRef<HTMLInputElement>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setServerError(null);

    const parsed = signInSchema.safeParse({ email, password });
    if (!parsed.success) {
      setServerError(firstIssue(parsed.error));
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await authClient.signIn.email({
        email: parsed.data.email,
        password: parsed.data.password,
      });

      if (error) {
        setServerError(error.message ?? "Those credentials were not accepted.");
        passwordField.current?.focus();
        return;
      }

      // Hard navigation so the dashboard is rendered by the server with the
      // session cookie this response just set.
      window.location.assign(next ?? "/");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      className="form"
      noValidate
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={onSubmit}
    >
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

      <div className="field">
        <label className="field__label" htmlFor={ids.password}>
          <Lock size={13} strokeWidth={1.75} aria-hidden />
          Password
        </label>
        <input
          className="field__input"
          ref={passwordField}
          id={ids.password}
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>

      <div className="form__actions">
        <button className="btn" type="submit" aria-disabled={submitting}>
          <LogIn size={16} strokeWidth={1.75} aria-hidden />
          {submitting ? "Signing in…" : "Sign in"}
        </button>
        <a className="link" href="/forgot-password">
          Forgot password?
        </a>
        <a
          className="link"
          href={next && next !== "/" ? `/sign-up?next=${encodeURIComponent(next)}` : "/sign-up"}
        >
          First run? Create an account
        </a>
      </div>

      {serverError ? (
        <p className="status" role="alert">
          <strong>The panel refused the request.</strong>
          {serverError}
        </p>
      ) : null}
    </form>
  );
}
