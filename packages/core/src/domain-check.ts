import { Resolver } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIPv6 } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { installToken } from "./crypto";

/**
 * Does a domain reach this install, and with a certificate browsers accept?
 *
 * The server often does not know its own public address (NAT, a CDN in front),
 * so nothing here compares addresses. The proxy answers one secret path per
 * domain, and a request sent to the domain's public address either comes back
 * with that secret or it does not.
 */

const TIMEOUT_MS = 5_000;
const MAX_ADDRESSES = 6;

/** Only this install can compute it, and it says nothing about the install. */
export function domainCheckToken(hostname: string): string {
  return installToken("domain-check", hostname);
}

export function domainCheckPath(token: string): string {
  return `/.well-known/enerthya/${token}`;
}

/** What answered at one of the domain's public addresses. */
export type AddressReach = { address: string; reach: "here" | "other" | "unreachable" };

export type DomainCertificate = { trusted: boolean; validFrom: Date; validTo: Date };

export type DomainEvidence = {
  addresses: AddressReach[];
  /** What this install's proxy presents for the domain; null when nothing yet. */
  certificate: DomainCertificate | null;
};

export type DomainVerdict = {
  status: "pending" | "active" | "failed";
  detail: string | null;
  issuedAt: Date | null;
  expiresAt: Date | null;
};

/** Turns what was observed into one status and one sentence about what to do. */
export function judgeDomain(
  hostname: string,
  evidence: DomainEvidence,
  /** The certificate authority's last refusal, when the proxy logged one. */
  refusal: string | null = null,
  /** The server that serves the domain, when it is not this one. */
  server: { name: string; host: string } | null = null,
): DomainVerdict {
  const address = server
    ? `the address of ${server.name} (${server.host})`
    : "this server's address";
  const certificate = evidence.certificate?.trusted ? evidence.certificate : null;
  const verdict = (status: DomainVerdict["status"], detail: string | null): DomainVerdict => ({
    status,
    detail,
    issuedAt: certificate?.validFrom ?? null,
    expiresAt: certificate?.validTo ?? null,
  });
  const listed = (reach: AddressReach["reach"]) =>
    evidence.addresses.filter((entry) => entry.reach === reach).map((entry) => entry.address);

  if (evidence.addresses.length === 0) {
    return verdict(
      "failed",
      `No DNS record was found for ${hostname}. Create an A record with ${address}.`,
    );
  }

  const here = listed("here");
  const other = listed("other");
  const unreachable = listed("unreachable");
  if (other.length > 0) {
    return verdict(
      "failed",
      here.length > 0
        ? `${hostname} also points to ${other.join(", ")}, where something else answers. Remove that record: some visitors are sent there.`
        : `${hostname} points to ${other.join(", ")}, where something else answers. Change its DNS record to ${address}.`,
    );
  }

  if (here.length === 0) {
    // Some routers do not let a machine open its own public address. A trusted
    // certificate proves that the authority reached this proxy from outside.
    return certificate
      ? verdict(
          "active",
          "This server could not open the domain's public address itself, so only the certificate was checked.",
        )
      : verdict(
          "failed",
          `${hostname} points to ${unreachable.join(", ")}, which did not answer. Check that it is ${address} and that ports 80 and 443 are open.`,
        );
  }

  if (certificate) return verdict("active", null);
  return refusal
    ? verdict("failed", `The certificate authority refused the certificate: ${refusal}`)
    : verdict("pending", "The DNS is right. Waiting for the certificate.");
}

export type CheckTargets = {
  httpPort?: number;
  httpsPort?: number;
  /** Where the proxy that serves the domain listens, as seen from here. */
  proxyHost?: string;
  /** Its ports, when they are not the public ones: a tunnel picks its own. */
  proxyHttpPort?: number;
  proxyHttpsPort?: number;
  resolve?: (hostname: string) => Promise<string[]>;
};

/** The domain's public addresses, straight from DNS: /etc/hosts would lie. */
async function resolveAddresses(hostname: string): Promise<string[]> {
  const resolver = new Resolver({ timeout: TIMEOUT_MS, tries: 2 });
  const results = await Promise.allSettled([
    resolver.resolve4(hostname),
    resolver.resolve6(hostname),
  ]);
  const failure = results.find(
    (result) =>
      result.status === "rejected" &&
      !["ENOTFOUND", "ENODATA"].includes((result.reason as NodeJS.ErrnoException).code ?? ""),
  );
  const addresses = results.flatMap((result) =>
    result.status === "fulfilled" ? result.value : [],
  );
  // "The resolver is down" must not be reported as "there is no record".
  if (addresses.length === 0 && failure?.status === "rejected") throw failure.reason;
  return addresses;
}

/** "token" when the secret came back, "answer" for any other reply, or null. */
function ask(
  secure: boolean,
  address: string,
  port: number,
  hostname: string,
  token: string,
): Promise<"token" | "answer" | null> {
  return new Promise((resolve) => {
    const send = secure ? httpsRequest : httpRequest;
    const request = send(
      {
        host: address,
        family: isIPv6(address) ? 6 : 4,
        port,
        path: domainCheckPath(token),
        headers: { host: hostname, "user-agent": "enerthya-domain-check" },
        agent: false,
        timeout: TIMEOUT_MS,
        // Whether the certificate is trusted is a separate question.
        ...(secure ? { servername: hostname, rejectUnauthorized: false } : {}),
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > token.length) response.destroy();
        });
        response.on("close", () =>
          resolve(response.statusCode === 200 && body === token ? "token" : "answer"),
        );
      },
    );
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(null));
    request.end();
  });
}

async function reachOf(
  address: string,
  hostname: string,
  token: string,
  ports: { http: number; https: number },
): Promise<AddressReach["reach"]> {
  const plain = await ask(false, address, ports.http, hostname, token);
  if (plain === "token") return "here";
  // A CDN may redirect port 80 itself, and port 80 may be closed.
  const secure = await ask(true, address, ports.https, hostname, token);
  if (secure === "token") return "here";
  return plain || secure ? "other" : "unreachable";
}

function presentedCertificate(
  host: string,
  port: number,
  hostname: string,
): Promise<DomainCertificate | null> {
  return new Promise((resolve) => {
    const socket = tlsConnect(
      { host, port, servername: hostname, rejectUnauthorized: false, timeout: TIMEOUT_MS },
      () => {
        const certificate = socket.getPeerCertificate();
        const trusted = socket.authorized;
        socket.destroy();
        resolve(
          certificate?.valid_to
            ? {
                trusted,
                validFrom: new Date(certificate.valid_from),
                validTo: new Date(certificate.valid_to),
              }
            : null,
        );
      },
    );
    socket.on("timeout", () => socket.destroy(new Error("timeout")));
    // Caddy aborts the handshake for a domain it has no certificate for yet.
    socket.on("error", () => resolve(null));
  });
}

/**
 * Looks at a domain from the outside and at the proxy from the inside. Returns
 * null when this install's own proxy does not answer the secret path: then the
 * route is not loaded yet, and nothing observed outside would mean anything.
 */
export async function observeDomain(
  hostname: string,
  {
    httpPort = 80,
    httpsPort = 443,
    proxyHost = "127.0.0.1",
    proxyHttpPort = httpPort,
    proxyHttpsPort = httpsPort,
    resolve = resolveAddresses,
  }: CheckTargets = {},
): Promise<DomainEvidence | null> {
  const token = domainCheckToken(hostname);
  if ((await ask(false, proxyHost, proxyHttpPort, hostname, token)) !== "token") return null;

  const addresses = (await resolve(hostname)).slice(0, MAX_ADDRESSES);
  const [reached, certificate] = await Promise.all([
    Promise.all(
      addresses.map(async (address) => ({
        address,
        reach: await reachOf(address, hostname, token, { http: httpPort, https: httpsPort }),
      })),
    ),
    presentedCertificate(proxyHost, proxyHttpsPort, hostname),
  ]);
  return { addresses: reached, certificate };
}

/**
 * The authority's last refusal for a domain, from Caddy's JSON log lines. Only
 * the issuer's own words are kept; the order URLs and counters are noise.
 */
export function certificateRefusal(hostname: string, lines: string[]): string | null {
  let refusal: string | null = null;
  for (const line of lines) {
    const start = line.indexOf("{");
    if (start === -1) continue;
    let entry: { logger?: string; msg?: string; identifier?: string; error?: string };
    try {
      entry = JSON.parse(line.slice(start)) as typeof entry;
    } catch {
      continue;
    }
    if (entry.identifier !== hostname || entry.logger !== "tls.obtain") continue;
    if (/obtained successfully/i.test(entry.msg ?? "")) refusal = null;
    else if (entry.error && /could not get certificate/i.test(entry.msg ?? "")) {
      refusal = entry.error.replace(/^HTTP \d+ urn:\S+ - /, "").slice(0, 400);
    }
  }
  return refusal;
}
