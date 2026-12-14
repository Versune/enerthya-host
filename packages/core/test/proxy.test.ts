import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { caddyConfig, proxyLostRoutes, publishRoutes } from "../src/proxy";
import { explainProxyError } from "../src/proxy-container";

describe("caddyConfig", () => {
  it("proxies each host to the port it was published on", () => {
    const config = caddyConfig([{ hostname: "app.example.com", port: 38275 }]);
    const routes = config.apps.http.servers.enerthya.routes;
    expect(routes).toHaveLength(1);
    expect(routes[0]?.match).toEqual([{ host: ["app.example.com"] }]);
    expect(routes[0]?.handle).toEqual([
      { handler: "reverse_proxy", upstreams: [{ dial: "127.0.0.1:38275" }] },
    ]);
  });

  it("answers each domain's secret path on both ports, before the application", () => {
    const { servers } = caddyConfig(
      [{ hostname: "app.example.com", port: 38275 }],
      (hostname) => `token-of-${hostname}`,
    ).apps.http;
    const check = {
      match: [
        {
          host: ["app.example.com"],
          path: ["/.well-known/enerthya/token-of-app.example.com"],
        },
      ],
      handle: [{ handler: "static_response", status_code: 200, body: "token-of-app.example.com" }],
      terminal: true,
    };
    expect(servers.enerthya?.routes[0]).toEqual(check);
    expect(servers.enerthya?.routes).toHaveLength(2);
    expect(servers.enerthya_check).toEqual({ listen: [":80"], routes: [check] });
  });

  it("does not listen on :80, so that Caddy redirects it to https", () => {
    const config = caddyConfig([{ hostname: "app.example.com", port: 38275 }]);
    expect(config.apps.http.servers.enerthya.listen).toEqual([":443"]);
  });

  it("sorts by hostname so the same set always produces the same document", () => {
    const a = caddyConfig([
      { hostname: "b.example.com", port: 1 },
      { hostname: "a.example.com", port: 2 },
    ]);
    const b = caddyConfig([
      { hostname: "a.example.com", port: 2 },
      { hostname: "b.example.com", port: 1 },
    ]);
    expect(a).toEqual(b);
    expect(a.apps.http.servers.enerthya.routes.map((r) => r.match[0]?.host[0])).toEqual([
      "a.example.com",
      "b.example.com",
    ]);
  });

  it("keeps the admin endpoint and its allowed origin in the document", () => {
    const config = caddyConfig([]);
    expect(config.admin).toEqual({
      listen: "127.0.0.1:2019",
      origins: ["http://127.0.0.1:2019"],
    });
  });

  it("produces a valid empty configuration when nothing is routed yet", () => {
    const config = caddyConfig([]);
    expect(config.apps.http.servers.enerthya.routes).toEqual([]);
  });
});

describe("caddyConfig follows the routes it is given", () => {
  it("a removed host is absent from the next document", () => {
    const before = caddyConfig([
      { hostname: "a.example.com", port: 3000 },
      { hostname: "b.example.com", port: 3001 },
    ]);
    const after = caddyConfig([{ hostname: "b.example.com", port: 3001 }]);
    expect(before.apps.http.servers.enerthya.routes).toHaveLength(2);
    expect(after.apps.http.servers.enerthya.routes.map((r) => r.match[0]?.host[0])).toEqual([
      "b.example.com",
    ]);
  });
});

describe("caddyConfig refuses what Caddy would reject", () => {
  it("refuses a hostname Caddy cannot match", () => {
    // A wildcard is syntax to Caddy, not a hostname; a single invalid entry
    // fails the whole /load and would block every other route.
    expect(() => caddyConfig([{ hostname: "*.example.com", port: 3000 }])).toThrow(
      /not a hostname/,
    );
    expect(() => caddyConfig([{ hostname: "example", port: 3000 }])).toThrow(/not a hostname/);
  });

  it("refuses a port outside 1–65535", () => {
    expect(() => caddyConfig([{ hostname: "app.example.com", port: 0 }])).toThrow(/not a port/);
    expect(() => caddyConfig([{ hostname: "app.example.com", port: Number.NaN }])).toThrow(
      /not a port/,
    );
  });

  it("refuses two applications claiming one host instead of picking a winner", () => {
    expect(() =>
      caddyConfig([
        { hostname: "app.example.com", port: 3000 },
        { hostname: "app.example.com", port: 3001 },
      ]),
    ).toThrow(/Two applications claim app\.example\.com/);
  });
});

describe("proxyLostRoutes", () => {
  /** Answers like Caddy's admin endpoint and returns its address. */
  async function admin(status: number, body: string) {
    const server = createServer((_request, response) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { url, close: () => new Promise((resolve) => server.close(resolve)) };
  }

  it("tells a configured proxy from one that came back empty", async () => {
    for (const [status, body, lost] of [
      [200, '[":443"]', false],
      [200, "null", true],
      [400, '{"error":"invalid traversal path at: config/apps/http"}', true],
      [500, "{}", false],
    ] as const) {
      const proxy = await admin(status, body);
      expect(await proxyLostRoutes(proxy.url), `${status} ${body}`).toBe(lost);
      await proxy.close();
    }
  });

  it("does not call a proxy empty because it did not answer", async () => {
    const proxy = await admin(200, "null");
    await proxy.close();
    expect(await proxyLostRoutes(proxy.url)).toBe(false);
  });
});

describe("the proxy of another server", () => {
  it("holds both ports before it has a domain", () => {
    const listens = (holdPorts: boolean) =>
      Object.values(caddyConfig([], undefined, { holdPorts }).apps.http.servers).flatMap(
        (server) => server.listen,
      );
    expect(listens(true).sort()).toEqual([":443", ":80"]);
    expect(listens(false)).toEqual([":443"]);
  });

  it("is called by the address it knows, not by that of the tunnel", async () => {
    process.env.ENCRYPTION_KEY ??= "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
    const asked: (string | undefined)[][] = [];
    const server = createServer((request, response) => {
      asked.push([request.headers.origin, request.headers.host]);
      request.resume().on("end", () => response.end());
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      await publishRoutes(url, [], { origin: "http://127.0.0.1:2019" });
      await publishRoutes(url, []);
    } finally {
      server.close();
    }
    expect(asked).toEqual([
      ["http://127.0.0.1:2019", "127.0.0.1:2019"],
      [url, url.slice("http://".length)],
    ]);
  });

  it("says which port is taken", () => {
    expect(
      explainProxyError(
        'The proxy refused the configuration (400): {"error":"loading new config: http app module: start: listening on :443: listen tcp :443: bind: address already in use"}',
      ),
    ).toMatch(/^Port 443 is already in use on this server\./);
    expect(explainProxyError("something else")).toBe("something else");
  });
});
