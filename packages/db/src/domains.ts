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

/** The server behind a domain, when it is not this machine. */
export type DomainHost = { id: string; name: string; host: string; servesDomains: boolean };
export type ServedDomain = DomainRoute & { server: DomainHost | null };

/**
 * Every domain whose application has a running deployment with a published
 * port, and the server that holds it. One route per application: the newest
 * running deployment wins, which is what the swap left serving.
 *
 * An older deployment on another server is never a fallback. Its port belongs
 * to that host, and the same number elsewhere may be another application.
 */
export async function selectServedDomains(db: Database): Promise<ServedDomain[]> {
  const rows = await db
    .select({
      hostname: domains.hostname,
      applicationId: domains.applicationId,
      port: deployments.hostPort,
      isLocal: servers.isLocal,
      serverId: servers.id,
      serverName: servers.name,
      serverHost: servers.host,
      servesDomains: servers.servesDomains,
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

  const usable = (port: number | null): port is number =>
    port !== null && Number.isInteger(port) && port >= 1 && port <= 65535;

  // Null: the newest deployment is remote and has no port, so nothing serves it.
  const serving = new Map<string, Omit<ServedDomain, "hostname"> | null>();
  for (const row of rows) {
    if (serving.has(row.applicationId)) continue;
    if (row.isLocal === false) {
      serving.set(
        row.applicationId,
        usable(row.port) && row.serverId
          ? {
              port: row.port,
              server: {
                id: row.serverId,
                name: row.serverName ?? "",
                host: row.serverHost ?? "",
                servesDomains: row.servesDomains === true,
              },
            }
          : null,
      );
    } else if (usable(row.port)) {
      serving.set(row.applicationId, { port: row.port, server: null });
    }
  }

  const served: ServedDomain[] = [];
  const seen = new Set<string>();
  for (const { hostname, applicationId } of rows) {
    const by = serving.get(applicationId);
    if (!by || seen.has(hostname)) continue;
    seen.add(hostname);
    served.push({ hostname, ...by });
  }
  return served;
}

/**
 * The routes of one proxy; null is this machine's. A host is told about its own
 * domains only: the list of the others is nobody's business there.
 */
export async function selectDomainRoutes(
  db: Database,
  serverId: string | null = null,
): Promise<DomainRoute[]> {
  const served = await selectServedDomains(db);
  return served
    .filter((domain) => (domain.server?.id ?? null) === serverId)
    .map(({ hostname, port }) => ({ hostname, port }));
}

/** Every hostname of an organization, with the application that answers for it. */
export async function selectHostnames(
  db: Database,
  organizationId: string,
): Promise<{ applicationId: string; hostname: string }[]> {
  return db
    .select({ applicationId: domains.applicationId, hostname: domains.hostname })
    .from(domains)
    .innerJoin(applications, eq(domains.applicationId, applications.id))
    .innerJoin(environments, eq(applications.environmentId, environments.id))
    .innerJoin(projects, eq(environments.projectId, projects.id))
    .where(eq(projects.organizationId, organizationId))
    .orderBy(desc(domains.isPrimary), asc(domains.hostname));
}
