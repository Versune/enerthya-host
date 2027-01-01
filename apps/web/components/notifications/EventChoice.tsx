"use client";

import {
  NOTIFICATION_EVENTS,
  type NotificationEvent,
  notificationEventLabel,
} from "@enerthya/core/notification-events";
import { type ReactNode, useId } from "react";

/** What a channel hears about; the same list when it is added and later. */
export function EventChoice({
  chosen,
  onChange,
  marks,
  message,
}: {
  chosen: NotificationEvent[];
  onChange: (events: NotificationEvent[]) => void;
  /** Set when a form refused the choice: what marks each box, and why. */
  marks?: { "aria-invalid"?: true; "aria-describedby"?: string };
  message?: ReactNode;
}) {
  const id = useId();
  return (
    <fieldset className="field">
      <legend className="field__label">Report</legend>
      {NOTIFICATION_EVENTS.map((event) => (
        <div className="field field--inline" key={event}>
          <input
            id={`${id}-${event}`}
            type="checkbox"
            {...marks}
            checked={chosen.includes(event)}
            onChange={(change) =>
              onChange(
                change.target.checked
                  ? [...chosen, event]
                  : chosen.filter((other) => other !== event),
              )
            }
          />
          <label className="field__label" htmlFor={`${id}-${event}`}>
            {notificationEventLabel(event)}
          </label>
        </div>
      ))}
      {message}
      <p className="field__hint">
        An application is reported after three minutes down, and memory after ten minutes above 90%.
        What lasts is reported once a day until it works again.
      </p>
    </fieldset>
  );
}
