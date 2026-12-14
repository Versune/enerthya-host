import {
  certificateRefusal,
  type DomainVerdict,
  judgeDomain,
  observeDomain,
} from "@enerthya/core/domain-check";
import { connectRuntime } from "@enerthya/core/runtime";
import {
  type DomainToCheck,
  getDb,
  type ServedDomain,
  selectDomainsToCheck,
  selectServedDomains,
  updateDomainCheck,
} from "@enerthya/db";
import { logger } from "./log";
import { notifyDomainFailure, notifyDomainRecovery } from "./notify";
import { openProxyPorts, remoteProxyLog } from "./remote-proxies";

const INTERVAL_MS = 10_000;
const CONCURRENCY = 4;
/** How long to wait before believing that a working domain stopped working. */
const CONFIRM_AFTER_MS = 5_000;
/**
 * How long a domain has to stay down before anyone is told. A deployment that
 * stops the previous version first leaves it without an answer for a moment.
 */
const REPORT_AFTER_MS = 2 * 60_000;

const NOT_DEPLOYED: DomainVerdict = {
  status: "pending",
  detail: "Nothing is deployed to serve it.",
  issuedAt: null,
  expiresAt: null,
};

/** The recent log of the proxy. Best effort: it only improves an explanation. */
async function proxyLogLines(): Promise<string[]> {
  const runtime = await connectRuntime();
  if (!runtime) return [];
  const proxies = await runtime.client.listContainers({
    filters: { label: ["com.docker.compose.service=proxy"] },
  });
  const logs = await Promise.all(
    proxies
      .filter((container) => container.Image.startsWith("caddy"))
      .map((container) =>
        runtime.client.getContainer(container.Id).logs({
          stdout: true,
          stderr: true,
          tail: 1000,
          since: Math.floor(Date.now() / 1000) - 3600,
        }),
      ),
  );
  return logs.flatMap((log) => log.toString("utf8").split("\n"));
}

async function observe({ hostname, server }: ServedDomain) {
  if (!server) return observeDomain(hostname);
  const ports = await openProxyPorts(server.id);
  if (!ports) return null;
  try {
    return await observeDomain(hostname, {
      proxyHttpPort: ports.http,
      proxyHttpsPort: ports.https,
    });
  } finally {
    await ports.close();
  }
}

async function examine(domain: ServedDomain): Promise<DomainVerdict | null> {
  const { hostname, server } = domain;
  if (server && !server.servesDomains) {
    return {
      status: "failed",
      detail: `${server.name} does not serve domains. Turn that on for it on the Servers page.`,
      issuedAt: null,
      expiresAt: null,
    };
  }
  const evidence = await observe(domain);
  if (!evidence) return null;
  const first = judgeDomain(hostname, evidence, null, server);
  if (first.status !== "pending") return first;
  const lines = await (server
    ? remoteProxyLog(server.id).then((log) => log.split("\n"))
    : proxyLogLines()
  ).catch(() => []);
  return judgeDomain(hostname, evidence, certificateRefusal(hostname, lines), server);
}

async function checkDomain(
  domain: DomainToCheck,
  served: Map<string, ServedDomain>,
): Promise<void> {
  let verdict: DomainVerdict | null = NOT_DEPLOYED;
  const route = served.get(domain.hostname);
  if (route) {
    verdict = await examine(route);
    if (domain.status === "active" && verdict && verdict.status !== "active") {
      await new Promise((resolve) => setTimeout(resolve, CONFIRM_AFTER_MS));
      verdict = await examine(route);
    }
  }
  // Null: the proxy has not loaded the route yet. The next pass asks again.
  if (!verdict) return;
  if (verdict.status !== domain.status) {
    logger.info(
      { hostname: domain.hostname, from: domain.status, to: verdict.status },
      "domain status changed",
    );
  }
  const now = new Date();
  // Only a domain that worked can stop working: one that still waits for its
  // DNS is already explained where it was added.
  const failingSince =
    verdict.status === "active" ? null : domain.status === "active" ? now : domain.failingSince;
  await updateDomainCheck(getDb(), domain.id, { ...verdict, failingSince });

  if (!failingSince) {
    if (domain.failingSince) await notifyDomainRecovery(domain.id);
  } else if (now.getTime() - failingSince.getTime() >= REPORT_AFTER_MS) {
    await notifyDomainFailure(domain, verdict.detail ?? "It does not answer.");
  }
}

/** Checks the domains that are due: often until one works, rarely afterwards. */
export async function checkDomains(): Promise<void> {
  const db = getDb();
  const due = await selectDomainsToCheck(db);
  if (due.length === 0) return;
  const served = new Map((await selectServedDomains(db)).map((route) => [route.hostname, route]));
  const queue = [...due];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let domain = queue.shift(); domain; domain = queue.shift()) {
        const { hostname } = domain;
        await checkDomain(domain, served).catch((error: unknown) =>
          logger.warn(
            { hostname, error: error instanceof Error ? error.message : String(error) },
            "could not check a domain",
          ),
        );
      }
    }),
  );
}

export function startDomainChecker(): void {
  // A worker without a proxy serves no domain, so it has nothing to check.
  if (!process.env.CADDY_ADMIN_URL) return;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await checkDomains();
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "could not check the domains",
      );
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), INTERVAL_MS);
  timer.unref();
}
