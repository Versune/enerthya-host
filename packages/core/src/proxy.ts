import { request as httpRequest } from "node:http";
import { domainCheckPath, domainCheckToken } from "./domain-check";
import { isValidHostname, isValidPort } from "./hostname";
import { UNAVAILABLE_STATUSES, unavailablePage } from "./unavailable-page";

/**
 * The reverse proxy is generated from the database, never edited by hand. This
 * module turns the routes the panel knows about into Caddy's JSON config and
 * loads it through the admin API — no config file on disk to drift, no restart.
 */
export type ProxyRoute = {
  hostname: string;
  /** Host port the application's container published. */
  port: number;
};

type CaddyRoute = {
  match: { host: string[]; path?: string[] }[];
  handle: (
    | { handler: "reverse_proxy"; upstreams: { dial: string }[] }
    | { handler: "static_response"; status_code: number; body: string }
  )[];
  terminal: boolean;
};

type CaddyErrorRoute = {
  match: { vars: Record<string, string[]>; header: Record<string, string[]> }[];
  handle: {
    handler: "static_response";
    status_code: number;
    headers: Record<string, string[]>;
    body: string;
  }[];
  terminal: boolean;
};

export type CaddyConfig = {
  /** Kept in the document on purpose: /load replaces everything, so a config
   * without the admin block would move the admin endpoint back to its default
   * and lose the origin the worker is allowed to call from. */
  admin: { listen: string; origins: string[] };
  apps: {
    http: {
      servers: Record<
        string,
        {
          listen: string[];
          routes: CaddyRoute[];
          errors?: { routes: CaddyErrorRoute[] };
        }
      >;
    };
  };
};

export const PROXY_SERVER = "enerthya";
const CHECK_SERVER = "enerthya_check";
export const ADMIN_LISTEN = "127.0.0.1:2019";
export const ADMIN_ORIGIN = "http://127.0.0.1:2019";

/**
 * The page a browser gets when the application does not answer. These run only
 * for an error of the proxy's own, so an application's 404 or 500 always reaches
 * the visitor as it was written. A client that did not ask for HTML keeps the
 * bare status.
 */
function unavailableRoutes(): CaddyErrorRoute[] {
  return UNAVAILABLE_STATUSES.flatMap((status) =>
    (["pt", "en"] as const).map((language) => ({
      match: [
        {
          vars: { "{http.error.status_code}": [String(status)] },
          header: {
            Accept: ["*text/html*"],
            ...(language === "pt" ? { "Accept-Language": ["pt*"] } : {}),
          },
        },
      ],
      handle: [
        {
          handler: "static_response" as const,
          status_code: status,
          headers: {
            "Content-Type": ["text/html; charset=utf-8"],
            "Cache-Control": ["no-store"],
            "Retry-After": ["15"],
          },
          body: unavailablePage(status, language),
        },
      ],
      terminal: true,
    })),
  );
}

/**
 * Deterministic by design: the same routes always produce the same document,
 * so a reload with nothing changed is a no-op instead of a diff.
 *
 * Invalid input throws here rather than reaching Caddy: one hostname it cannot
 * parse fails the whole /load, which would block every other route too, and a
 * duplicate host silently picks a winner by sort order.
 *
 * `holdPorts` listens on :80 even without a domain, so a port another program
 * uses is found when a server is asked to serve domains and not at the first one.
 *
 * With `checkToken`, each domain also answers its secret path on both ports;
 * see `domain-check.ts`.
 */
export function caddyConfig(
  routes: ProxyRoute[],
  checkToken?: (hostname: string) => string,
  { holdPorts = false }: { holdPorts?: boolean } = {},
): CaddyConfig {
  const seen = new Set<string>();
  for (const route of routes) {
    if (!isValidHostname(route.hostname)) {
      throw new Error(`The proxy cannot route "${route.hostname}": not a hostname.`);
    }
    if (!isValidPort(route.port)) {
      throw new Error(`The proxy cannot route ${route.hostname}: ${route.port} is not a port.`);
    }
    if (seen.has(route.hostname)) {
      throw new Error(`Two applications claim ${route.hostname}; only one can be routed.`);
    }
    seen.add(route.hostname);
  }

  // Byte order, not locale order: the sort decides which of two equivalent
  // hosts wins in Caddy, and it must not vary with the host's locale.
  const sorted = [...routes].sort((a, b) =>
    a.hostname < b.hostname ? -1 : a.hostname > b.hostname ? 1 : 0,
  );

  const checks: CaddyRoute[] = checkToken
    ? sorted.map(({ hostname }) => {
        const token = checkToken(hostname);
        return {
          match: [{ host: [hostname], path: [domainCheckPath(token)] }],
          handle: [{ handler: "static_response" as const, status_code: 200, body: token }],
          terminal: true,
        };
      })
    : [];

  return {
    admin: { listen: ADMIN_LISTEN, origins: [ADMIN_ORIGIN] },
    apps: {
      http: {
        servers: {
          [PROXY_SERVER]: {
            // Only :443. Caddy opens :80 itself, to answer certificate
            // challenges and redirect everything else. Listing :80 here made
            // it serve every domain in plain text as well.
            listen: [":443"],
            routes: checks.concat(
              sorted.map((route) => ({
                match: [{ host: [route.hostname] }],
                handle: [
                  {
                    handler: "reverse_proxy" as const,
                    upstreams: [{ dial: `127.0.0.1:${route.port}` }],
                  },
                ],
                terminal: true,
              })),
            ),
            errors: { routes: unavailableRoutes() },
          },
          // Caddy adds its redirects to a server that already listens on :80,
          // after these routes.
          ...(checks.length > 0 || holdPorts
            ? { [CHECK_SERVER]: { listen: [":80"], routes: checks } }
            : {}),
        },
      },
    },
  };
}

/**
 * Whether Caddy is running without the routes it was given. It keeps them in
 * memory only, so a restart brings it back with the bootstrap file and no
 * domain. A Caddy that does not answer is not "empty": it may be starting, and
 * the next check will tell.
 */
export async function proxyLostRoutes(adminUrl: string): Promise<boolean> {
  const base = adminUrl.replace(/\/$/, "");
  try {
    const response = await fetch(`${base}/config/apps/http/servers/${PROXY_SERVER}/listen`, {
      headers: { origin: base },
      signal: AbortSignal.timeout(5_000),
    });
    // A path that does not exist is a 400, or null when only its parent does.
    if (response.status === 400 || response.status === 404) return true;
    return response.ok && (await response.json()) === null;
  } catch {
    return false;
  }
}

/**
 * Sends the whole config to Caddy's admin API, replacing what was there. Through
 * a tunnel the address is not the one Caddy knows itself by, and it refuses both
 * a host and an origin it was not told about, so `origin` names them apart.
 */
export async function publishRoutes(
  adminUrl: string,
  routes: ProxyRoute[],
  { origin, holdPorts }: { origin?: string; holdPorts?: boolean } = {},
): Promise<void> {
  const base = adminUrl.replace(/\/$/, "");
  const { status, body } = await postJson(
    `${base}/load`,
    // Caddy's admin endpoint checks who is asking. It needs a real origin from
    // its allowed list rather than the empty one it would otherwise see.
    { origin: origin ?? base, host: new URL(origin ?? base).host },
    JSON.stringify(caddyConfig(routes, domainCheckToken, { holdPorts })),
  );
  if (status < 200 || status >= 300) {
    throw new Error(`The proxy refused the configuration (${status}): ${body.slice(0, 300)}`);
  }
}

/**
 * Routes the operator keeps outside the panel's database, read from
 * `PROXY_STATIC_ROUTES` as a JSON list of `{"hostname", "port"}`. For a site
 * served on this machine that the panel does not manage: a publish replaces the
 * whole config, so without this its route would be dropped every time.
 *
 * Never throws: a typo here must not keep the panel's own domains from being
 * published. What cannot be routed is left out and described in `problems`.
 */
export function parseStaticRoutes(raw: string | undefined): {
  routes: ProxyRoute[];
  problems: string[];
} {
  const routes: ProxyRoute[] = [];
  const problems: string[] = [];
  if (!raw?.trim()) return { routes, problems };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { routes, problems: ["PROXY_STATIC_ROUTES is not valid JSON."] };
  }
  if (!Array.isArray(value)) {
    return { routes, problems: ["PROXY_STATIC_ROUTES must be a JSON list."] };
  }
  for (const entry of value) {
    const { hostname, port } = (entry ?? {}) as Partial<ProxyRoute>;
    if (typeof hostname !== "string" || typeof port !== "number") {
      problems.push('Each PROXY_STATIC_ROUTES entry needs a "hostname" and a "port".');
    } else if (!isValidHostname(hostname)) {
      problems.push(`PROXY_STATIC_ROUTES cannot route "${hostname}": not a hostname.`);
    } else if (!isValidPort(port)) {
      problems.push(`PROXY_STATIC_ROUTES cannot route ${hostname}: ${port} is not a port.`);
    } else if (routes.some((route) => route.hostname === hostname)) {
      problems.push(`PROXY_STATIC_ROUTES lists ${hostname} more than once; the first one is used.`);
    } else {
      routes.push({ hostname, port });
    }
  }
  return { routes, problems };
}

/** `fetch` drops a `host` header without a word, and the tunnel needs one. */
function postJson(
  url: string,
  headers: Record<string, string>,
  payload: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      {
        method: "POST",
        agent: false,
        headers: {
          ...headers,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
        },
        signal: AbortSignal.timeout(10_000),
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          body += chunk;
        });
        response.on("error", reject);
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    request.on("error", reject);
    request.end(payload);
  });
}
