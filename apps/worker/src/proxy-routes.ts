import { type ProxyRoute, parseStaticRoutes } from "@enerthya/core/proxy";
import { type Database, selectDomainRoutes } from "@enerthya/db";
import { logger } from "./log";

/**
 * Everything this machine's proxy should serve: the domains the panel knows,
 * plus the routes the operator keeps in `PROXY_STATIC_ROUTES`. Every publish
 * replaces the whole config, so a route left out here is dropped at the next one.
 *
 * A hostname in both lists goes to the operator's route: Caddy's config refuses
 * it twice, and that would stop every other route from being published.
 */
export async function localProxyRoutes(db: Database): Promise<ProxyRoute[]> {
  const { routes, problems } = parseStaticRoutes(process.env.PROXY_STATIC_ROUTES);
  const kept = new Set(routes.map((route) => route.hostname));
  const domains = await selectDomainRoutes(db);
  for (const { hostname } of domains) {
    if (kept.has(hostname)) {
      problems.push(`${hostname} is also a panel domain; PROXY_STATIC_ROUTES is used.`);
    }
  }
  if (problems.length > 0) logger.warn({ problems }, "static proxy routes need attention");
  return [...domains.filter((route) => !kept.has(route.hostname)), ...routes];
}
