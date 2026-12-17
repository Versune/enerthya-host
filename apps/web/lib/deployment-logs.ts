import { getDb, searchDeploymentLogs } from "@enerthya/db";

export type LogSearchFilters = { query: string; applicationId: string };

/** Stored deployment log matches, scoped to one organization. */
export function searchLogs(organizationId: string, filters: LogSearchFilters) {
  return searchDeploymentLogs(getDb(), organizationId, {
    query: filters.query,
    applicationId: filters.applicationId || undefined,
    limit: 50,
  });
}
