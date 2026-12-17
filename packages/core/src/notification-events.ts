/** What a notification channel can ask to be told about. */
export const NOTIFICATION_EVENTS = [
  "deployment.failed",
  "application.failed",
  "memory.high",
  "disk.high",
  "backup.failed",
  "domain.failed",
] as const;

export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

const LABELS: Record<NotificationEvent, string> = {
  "deployment.failed": "Failed deployments",
  "application.failed": "Applications that stop",
  "memory.high": "Memory running out",
  "disk.high": "Disks running out",
  "backup.failed": "Failed backups",
  "domain.failed": "Domains that stop working",
};

/** The event in words; an event this release does not know is shown as stored. */
export function notificationEventLabel(event: string): string {
  return LABELS[event as NotificationEvent] ?? event;
}
