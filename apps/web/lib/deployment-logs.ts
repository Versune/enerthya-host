import { getDb, searchDeploymentLogs, searchRuntimeLogs } from "@enerthya/db";

export type LogSearchFilters = { query: string; applicationId: string };

/** Stored deployment log matches, scoped to one organization. */
export function searchLogs(organizationId: string, filters: LogSearchFilters) {
  return searchDeploymentLogs(getDb(), organizationId, {
    query: filters.query,
    applicationId: filters.applicationId || undefined,
    limit: 50,
  });
}

/** Collected container output matches, scoped to one organization. */
export function searchContainerLogs(organizationId: string, filters: LogSearchFilters) {
  return searchRuntimeLogs(getDb(), organizationId, {
    query: filters.query,
    applicationId: filters.applicationId || undefined,
    limit: 50,
  });
}
