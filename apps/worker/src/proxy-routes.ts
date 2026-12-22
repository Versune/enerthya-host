import { type ProxyRoute, parseStaticRoutes } from "@enerthya/core/proxy";
import { type Database, selectDomainRoutes } from "@enerthya/db";

/**
 * Everything this machine's proxy should serve: the domains the panel knows,
 * plus the routes the operator keeps in `PROXY_STATIC_ROUTES`. Every publish
 * replaces the whole config, so a route left out here is dropped at the next one.
 */
export async function localProxyRoutes(db: Database): Promise<ProxyRoute[]> {
  return [...(await selectDomainRoutes(db)), ...parseStaticRoutes(process.env.PROXY_STATIC_ROUTES)];
}
