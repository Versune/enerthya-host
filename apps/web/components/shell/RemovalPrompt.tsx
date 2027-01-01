"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";

/**
 * Asks before something is removed, in the place of the button that was pressed.
 * With `typed`, the name has to be written out: for what cannot be brought back.
 * While it waits the buttons stay focusable, so the focus is still there when an
 * error comes back. Whoever shows it gives the focus back when it is cancelled.
 */
export function RemovalPrompt({
  title,
  children,
  confirmLabel,
  pending,
  error,
  typed,
  onCancel,
  onConfirm,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  pending: boolean;
  error?: string | null;
  typed?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const inputId = useId();
  const [written, setWritten] = useState("");

  // The button that had the focus is gone; the safe answer takes it.
  useEffect(() => cancel.current?.focus(), []);

  return (
    <fieldset className="removal">
      <legend>{title}</legend>
      {children}
      {typed ? (
        <div className="field">
          <label className="field__label" htmlFor={inputId}>
            Type {typed} to confirm
          </label>
          <input
            className="field__input"
            id={inputId}
            autoComplete="off"
            value={written}
            disabled={pending}
            onChange={(event) => setWritten(event.target.value)}
          />
        </div>
      ) : null}
      <div className="project__actions">
        <button
          ref={cancel}
          className="btn btn--quiet"
          type="button"
          aria-disabled={pending}
          onClick={() => {
            if (!pending) onCancel();
          }}
        >
          Cancel
        </button>
        <button
          className="btn btn--quiet btn--destructive"
          type="button"
          disabled={typed !== undefined && written.trim() !== typed}
          aria-disabled={pending}
          onClick={() => {
            if (!pending) onConfirm();
          }}
        >
          {pending ? "Removing…" : confirmLabel}
        </button>
      </div>
      {error ? (
        <span className="server__error" role="alert">
          {error}
        </span>
      ) : null}
    </fieldset>
  );
}
