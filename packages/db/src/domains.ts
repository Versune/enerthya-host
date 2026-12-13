import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { Database } from "./client";
import { applicationInOrganization } from "./deployments";
import { applications, deployments, domains, environments, projects, servers } from "./schema";

export type DomainSummary = {
  id: string;
  hostname: string;
  isPrimary: boolean;
  status: (typeof domains.$inferSelect)["status"];
  statusDetail: string | null;
  certificateExpiresAt: Date | null;
  lastCheckedAt: Date | null;
};

export async function selectDomains(
  db: Database,
  organizationId: string,
  applicationId: string,
): Promise<DomainSummary[]> {
  if (!(await applicationInOrganization(db, organizationId, applicationId))) return [];
  return db
    .select({
      id: domains.id,
      hostname: domains.hostname,
      isPrimary: domains.isPrimary,
      status: domains.status,
      statusDetail: domains.statusDetail,
      certificateExpiresAt: domains.certificateExpiresAt,
      lastCheckedAt: domains.lastCheckedAt,
    })
    .from(domains)
    .where(eq(domains.applicationId, applicationId))
    .orderBy(domains.hostname);
}

/** Every address of one organization, with the application behind it. */
export function selectOrganizationDomains(
  db: Database,
  organizationId: string,
): Promise<(DomainSummary & { applicationId: string; applicationName: string })[]> {
  return db
    .select({
      id: domains.id,
      hostname: domains.hostname,
      isPrimary: domains.isPrimary,
      status: domains.status,
      statusDetail: domains.statusDetail,
      certificateExpiresAt: domains.certificateExpiresAt,
      lastCheckedAt: domains.lastCheckedAt,
      applicationId: applications.id,
      applicationName: applications.name,
    })
    .from(domains)
    .innerJoin(applications, eq(domains.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(asc(domains.hostname));
}

export async function insertDomain(
  db: Database,
  organizationId: string,
  input: { id: string; applicationId: string; hostname: string },
): Promise<boolean> {
  if (!(await applicationInOrganization(db, organizationId, input.applicationId))) return false;
  const [application] = await db
    .select({ kind: applications.kind })
    .from(applications)
    .where(eq(applications.id, input.applicationId))
    .limit(1);
  // Domains route HTTP traffic: a background service has no published port and
  // a stored route for it would poison the install-wide proxy document. A
  // Compose stack publishes its entry service's port, so it keeps one.
  if (!application || !ROUTABLE_KINDS.includes(application.kind)) return false;
  await db.insert(domains).values({
    id: input.id,
    applicationId: input.applicationId,
    hostname: input.hostname,
  });
  return true;
}

export type DomainToCheck = {
  id: string;
  hostname: string;
  status: DomainSummary["status"];
  failingSince: Date | null;
  applicationId: string;
  applicationName: string;
};

/**
 * The domains whose check is due: every half minute until one works, so the
 * operator sees a DNS change arrive, and every ten minutes afterwards. The
 * longest unchecked come first.
 */
export async function selectDomainsToCheck(
  db: Database,
  now: Date = new Date(),
  limit = 50,
): Promise<DomainToCheck[]> {
  const before = (ms: number) => new Date(now.getTime() - ms);
  return db
    .select({
      id: domains.id,
      hostname: domains.hostname,
      status: domains.status,
      failingSince: domains.failingSince,
      applicationId: domains.applicationId,
      applicationName: applications.name,
    })
    .from(domains)
    .innerJoin(applications, eq(domains.applicationId, applications.id))
    .where(
      or(
        isNull(domains.lastCheckedAt),
        and(ne(domains.status, "active"), lt(domains.lastCheckedAt, before(30_000))),
        lt(domains.lastCheckedAt, before(10 * 60_000)),
      ),
    )
    .orderBy(sql`${asc(domains.lastCheckedAt)} nulls first`)
    .limit(limit);
}

export async function updateDomainCheck(
  db: Database,
  id: string,
  result: {
    status: DomainSummary["status"];
    detail: string | null;
    issuedAt: Date | null;
    expiresAt: Date | null;
    failingSince: Date | null;
  },
): Promise<void> {
  const now = new Date();
  await db
    .update(domains)
    .set({
      status: result.status,
      statusDetail: result.detail,
      sslIssuedAt: result.issuedAt,
      certificateExpiresAt: result.expiresAt,
      failingSince: result.failingSince,
      lastCheckedAt: now,
      updatedAt: now,
    })
    .where(eq(domains.id, id));
}

export async function deleteDomain(
  db: Database,
  organizationId: string,
  applicationId: string,
  id: string,
): Promise<boolean> {
  if (!(await applicationInOrganization(db, organizationId, applicationId))) return false;
  const rows = await db
    .delete(domains)
    .where(and(eq(domains.id, id), eq(domains.applicationId, applicationId)))
    .returning({ id: domains.id });
  return rows.length > 0;
}

/**
 * Whether any hostname points at this application. The worker asks before it
 * promises a swap without a gap: with a domain, the proxy is the thing that
 * moves the traffic, and a failed publish is a failed deployment.
 */
export async function applicationHasDomains(db: Database, applicationId: string): Promise<boolean> {
  const rows = await db
    .select({ id: domains.id })
    .from(domains)
    .where(eq(domains.applicationId, applicationId))
    .limit(1);
  return rows.length > 0;
}

/**
 * The kinds a hostname can point at: both publish one HTTP port. Accepting a
 * domain and routing it read the same list, so one cannot drift from the other.
 */
const ROUTABLE_KINDS: (typeof applications.$inferSelect)["kind"][] = ["web", "compose"];

export type DomainRoute = { hostname: string; port: number };

/**
 * Every domain whose application has a running deployment with a published
 * port. One route per application: the newest running deployment wins, which is
 * what the swap left serving.
 *
 * The proxy runs on this machine, so an application whose newest deployment is
 * on a remote host gets no route: its port belongs to that host, and the same
 * number here may be another application. It does not fall back to an older
 * local deployment either, which is no longer the one serving.
 */
export async function selectDomainRoutes(db: Database): Promise<DomainRoute[]> {
  const rows = await db
    .select({
      hostname: domains.hostname,
      applicationId: domains.applicationId,
      port: deployments.hostPort,
      isLocal: servers.isLocal,
    })
    .from(domains)
    .innerJoin(applications, eq(domains.applicationId, applications.id))
    .innerJoin(deployments, eq(deployments.applicationId, applications.id))
    // A deployment recorded before it carried a server follows its application,
    // as the worker does; no server at all means this machine.
    .leftJoin(
      servers,
      eq(servers.id, sql`coalesce(${deployments.serverId}, ${applications.serverId})`),
    )
    .where(and(eq(deployments.status, "running"), inArray(applications.kind, ROUTABLE_KINDS)))
    .orderBy(desc(deployments.finishedAt));

  const newestPort = new Map<string, number>();
  const remote = new Set<string>();
  for (const row of rows) {
    if (remote.has(row.applicationId)) continue;
    if (row.isLocal === false && !newestPort.has(row.applicationId)) {
      remote.add(row.applicationId);
      continue;
    }
    const port = row.port;
    if (
      port !== null &&
      Number.isInteger(port) &&
      port >= 1 &&
      port <= 65535 &&
      !newestPort.has(row.applicationId)
    ) {
      newestPort.set(row.applicationId, port);
    }
  }

  const routes: DomainRoute[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const port = newestPort.get(row.applicationId);
    if (port === undefined || seen.has(row.hostname)) continue;
    seen.add(row.hostname);
    routes.push({ hostname: row.hostname, port });
  }
  return routes;
}
