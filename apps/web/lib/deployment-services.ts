import type { DeploymentServiceRow, DeploymentServiceStatus } from "@enerthya/db";

/**
 * The panel's word for a service state. `pending` is a planned row the worker
 * has not touched yet, so "Waiting" reads better than the enum value while the
 * finished states keep the same words the rest of the panel uses.
 */
const SERVICE_STATUS_LABELS: Record<DeploymentServiceStatus, string> = {
  pending: "Waiting",
  building: "Building",
  starting: "Starting",
  healthy: "Ready",
  failed: "Failed",
  stopped: "Stopped",
};

/** One service status in sentence case, never the raw enum value. */
export function serviceStatusLabel(status: DeploymentServiceStatus): string {
  return SERVICE_STATUS_LABELS[status];
}

/**
 * Whether the worker recorded a passed health check for this service. The URL
 * is written only when the check runs and passes, so its presence is also the
 * healthcheck record the panel can trust.
 */
export function hasHealthcheck(service: Pick<DeploymentServiceRow, "healthcheckUrl">): boolean {
  return Boolean(service.healthcheckUrl);
}

/** The failure a service recorded, trimmed; null when it has nothing to say. */
export function serviceError(service: Pick<DeploymentServiceRow, "error">): string | null {
  const text = service.error?.trim();
  return text ? text : null;
}
