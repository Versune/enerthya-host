import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  type AddressReach,
  certificateRefusal,
  domainCheckPath,
  domainCheckToken,
  judgeDomain,
  observeDomain,
} from "../src/domain-check";

const HOST = "shop.example.com";
const certificate = {
  trusted: true,
  validFrom: new Date("2026-12-13T00:00:00Z"),
  validTo: new Date("2027-03-13T00:00:00Z"),
};
const at = (address: string, reach: AddressReach["reach"]): AddressReach => ({ address, reach });

describe("judgeDomain", () => {
  it("is active when the domain reaches the proxy and its certificate is trusted", () => {
    expect(judgeDomain(HOST, { addresses: [at("203.0.113.5", "here")], certificate })).toEqual({
      status: "active",
      detail: null,
      issuedAt: certificate.validFrom,
      expiresAt: certificate.validTo,
    });
  });

  it("says what is wrong with the DNS, naming the address", () => {
    const judge = (addresses: AddressReach[], cert: typeof certificate | null = null) =>
      judgeDomain(HOST, { addresses, certificate: cert });

    expect(judge([])).toMatchObject({ status: "failed", detail: expect.stringMatching(/No DNS/) });
    expect(judge([at("198.51.100.7", "other")])).toMatchObject({
      status: "failed",
      detail: expect.stringMatching(/points to 198\.51\.100\.7, where something else answers/),
    });
    expect(judge([at("198.51.100.7", "unreachable")])).toMatchObject({
      status: "failed",
      detail: expect.stringMatching(/198\.51\.100\.7, which did not answer/),
    });
    // One stale record sends part of the visitors elsewhere, however good the
    // certificate is.
    expect(
      judge([at("203.0.113.5", "here"), at("2001:db8::1", "other")], certificate),
    ).toMatchObject({
      status: "failed",
      detail: expect.stringMatching(/also points to 2001:db8::1/),
    });
  });

  it("waits for the certificate, and reports the authority's refusal", () => {
    const evidence = { addresses: [at("203.0.113.5", "here")], certificate: null };
    expect(judgeDomain(HOST, evidence).status).toBe("pending");
    expect(judgeDomain(HOST, evidence, "CAA record forbids issuance")).toMatchObject({
      status: "failed",
      detail: expect.stringMatching(/CAA record forbids issuance/),
    });
    // Caddy's own authority signs *.localhost; no browser accepts that.
    const untrusted = { ...evidence, certificate: { ...certificate, trusted: false } };
    expect(judgeDomain(HOST, untrusted)).toMatchObject({ status: "pending", expiresAt: null });
  });

  it("trusts the certificate when the server cannot open its own public address", () => {
    expect(
      judgeDomain(HOST, { addresses: [at("203.0.113.5", "unreachable")], certificate }),
    ).toMatchObject({ status: "active", detail: expect.stringMatching(/only the certificate/) });
  });
});

describe("observeDomain", () => {
  const previous = process.env.ENCRYPTION_KEY;
  const servers: Server[] = [];

  beforeAll(() => {
    process.env.ENCRYPTION_KEY = "ab".repeat(32);
  });
  afterAll(() => {
    if (previous === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = previous;
  });
  afterEach(async () => {
    await Promise.all(
      servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
    );
  });

  async function listen(address: string, port: number, ours: boolean): Promise<number> {
    const server = createServer((request, response) => {
      const token = domainCheckToken(HOST);
      const asked = request.url === domainCheckPath(token) && request.headers.host === HOST;
      response.end(ours && asked ? token : "another site");
    });
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.on("error", reject);
      server.listen(port, address, resolve);
    });
    return (server.address() as AddressInfo).port;
  }

  it("recognises this install by its secret, whatever else answers", async () => {
    const httpPort = await listen("127.0.0.1", 0, true);
    await listen("127.0.0.2", httpPort, false);
    const evidence = await observeDomain(HOST, {
      httpPort,
      httpsPort: 1,
      resolve: async () => ["127.0.0.1", "127.0.0.2", "127.0.0.3"],
    });
    expect(evidence).toEqual({
      addresses: [
        at("127.0.0.1", "here"),
        at("127.0.0.2", "other"),
        at("127.0.0.3", "unreachable"),
      ],
      certificate: null,
    });
  });

  it("draws no conclusion while its own proxy has not loaded the route", async () => {
    const httpPort = await listen("127.0.0.1", 0, false);
    expect(
      await observeDomain(HOST, { httpPort, httpsPort: 1, resolve: async () => ["127.0.0.1"] }),
    ).toBeNull();
  });

  it("gives each domain its own secret", () => {
    expect(domainCheckToken(HOST)).toMatch(/^[0-9a-f]{32}$/);
    expect(domainCheckToken(HOST)).not.toBe(domainCheckToken("other.example.com"));
  });
});

describe("certificateRefusal", () => {
  // Written by Caddy 2 against Let's Encrypt's staging directory.
  const refused =
    '{"level":"error","ts":1797141857.9,"logger":"tls.obtain","msg":"could not get certificate from issuer","identifier":"shop.example.com","issuer":"acme-v02.api.letsencrypt.org-directory","error":"HTTP 400 urn:ietf:params:acme:error:dns - DNS problem: NXDOMAIN looking up A for shop.example.com"}';

  it("keeps the authority's words, for this domain only", () => {
    const lines = [
      "\u0001\u0000\u0000\u0000",
      `\u0002\u0000\u0000\u0000\u0000\u0000\u0001${refused}`,
    ];
    expect(certificateRefusal(HOST, lines)).toBe(
      "DNS problem: NXDOMAIN looking up A for shop.example.com",
    );
    expect(certificateRefusal("other.example.com", lines)).toBeNull();
  });

  it("forgets a refusal once the certificate arrived", () => {
    const obtained =
      '{"level":"info","logger":"tls.obtain","msg":"certificate obtained successfully","identifier":"shop.example.com"}';
    expect(certificateRefusal(HOST, [refused, obtained])).toBeNull();
  });
});
