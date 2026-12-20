import { deploymentStatus } from "@enerthya/db";
import { z } from "zod";

export const DEPLOYMENTS_PER_PAGE = 40;

export const deploymentHistorySearch = z.object({
  application: z.string().trim().max(200).catch(""),
  environment: z.string().trim().max(120).catch(""),
  status: z.enum(["", ...deploymentStatus.enumValues]).catch(""),
  server: z.string().trim().max(200).catch(""),
  page: z.coerce
    .number()
    .int()
    .min(1)
    .max(Math.floor(Number.MAX_SAFE_INTEGER / DEPLOYMENTS_PER_PAGE))
    .catch(1),
});

export type DeploymentSearchParams = Record<string, string | string[] | undefined>;

export function deploymentHistoryQuery({
  application,
  environment,
  status,
  server,
  page,
}: z.infer<typeof deploymentHistorySearch>): string {
  const params = new URLSearchParams();
  if (application) params.set("application", application);
  if (environment) params.set("environment", environment);
  if (status) params.set("status", status);
  if (server) params.set("server", server);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `?${query}` : "";
}
