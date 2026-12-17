import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCommand } from "../src/args";
import { readConnection } from "../src/config";
import { CliError } from "../src/errors";
import { runCli } from "../src/index";

type SeenRequest = { url: string; init?: RequestInit };

function headersOf(init?: RequestInit): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>;
}

function fakePanel(options: {
  token?: () => Response;
  apps?: unknown;
  seen?: SeenRequest[];
}): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const target =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    options.seen?.push({ url: target, init });
    if (target === "http://panel.test/api/cli/token") {
      if (options.token) return options.token();
      return new Response(JSON.stringify({ key: "enerthya_login_key" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (target === "http://panel.test/api/mcp") {
      const body = JSON.parse(String(init?.body)) as { id: number };
      const message = {
        jsonrpc: "2.0",
        id: body.id,
        result: {
          content: [
            { type: "text", text: JSON.stringify(options.apps ?? [{ id: "a1", name: "Web" }]) },
          ],
          isError: false,
        },
      };
      return new Response(`event: message\ndata: ${JSON.stringify(message)}\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    }
    throw new Error(`Unexpected request: ${target}`);
  }) as typeof fetch;
}

type LoginRun = {
  code: number;
  out: string;
  err: string;
  auth: URL;
  callback: URL;
  state: string;
  response: Response;
  env: NodeJS.ProcessEnv;
};

async function runLogin(
  panelFetch: typeof fetch,
  callbackRequest: (callback: URL, state: string) => string,
): Promise<LoginRun> {
  const home = await mkdtemp(join(tmpdir(), "enerthya-cli-"));
  const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, "config") };
  const out: string[] = [];
  const err: string[] = [];
  let resolveAuthorization!: (line: string) => void;
  const authorization = new Promise<string>((resolve) => {
    resolveAuthorization = resolve;
  });
  const pending = runCli(["login", "http://panel.test/"], {
    out: (line) => {
      out.push(line);
      if (line.includes("/cli-login?")) resolveAuthorization(line);
    },
    err: (line) => err.push(line),
    env,
    fetch: panelFetch,
  });

  let sent = false;
  let cleanup: string | undefined;
  try {
    const auth = new URL(await authorization);
    const callback = new URL(auth.searchParams.get("callback") ?? "");
    const state = auth.searchParams.get("state") ?? "";
    const fallback = new URL(callback);
    fallback.searchParams.set("code", "cleanup-code");
    fallback.searchParams.set("state", state);
    cleanup = fallback.toString();
    const response = await fetch(callbackRequest(callback, state));
    sent = true;
    const code = await pending;
    return {
      code,
      out: out.join("\n"),
      err: err.join("\n"),
      auth,
      callback,
      state,
      response,
      env,
    };
  } finally {
    if (!sent && cleanup) await fetch(cleanup).catch(() => {});
    await pending.catch(() => {});
  }
}

describe("login arguments", () => {
  it("parses login with a trimmed url", () => {
    expect(parseCommand(["login", " http://panel.test/ "])).toEqual({
      name: "login",
      url: "http://panel.test/",
    });
  });

  it("names missing or extra arguments and refuses unknown flags", () => {
    expect(() => parseCommand(["login"])).toThrow("login needs the panel address: <url>.");
    expect(() => parseCommand(["login", "http://panel.test/", "extra"])).toThrow(
      "login takes one panel address: <url>.",
    );
    expect(() => parseCommand(["login", "--nope", "http://panel.test/"])).toThrow(CliError);
  });

  it("prints the login line in help", async () => {
    const out: string[] = [];
    const code = await runCli(["help"], { out: (line) => out.push(line), err: () => {} });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain(
      "  enerthya-host login <url>                    Sign in through the panel and save an access key",
    );
  });
});

describe("login through the panel", () => {
  it("logs in through the loopback callback and saves the connection", async () => {
    const seen: SeenRequest[] = [];
    const result = await runLogin(fakePanel({ seen }), (callback, state) => {
      const target = new URL(callback);
      target.searchParams.set("code", "login-code");
      target.searchParams.set("state", state);
      return target.toString();
    });

    expect(result.code).toBe(0);
    expect(result.auth.origin).toBe("http://panel.test");
    expect(result.auth.pathname).toBe("/cli-login");
    expect(result.auth.searchParams.get("callback")).toBe(result.callback.toString());
    expect(result.callback.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(result.callback.pathname).toBe("/callback");
    expect(result.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.response.status).toBe(200);
    expect(result.response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(result.response.headers.get("cache-control")).toBe("no-store");
    await expect(result.response.text()).resolves.toBe(
      "Login complete. You can close this window and return to the terminal.",
    );

    expect(result.out).toContain("Open this address in your browser to sign in:");
    expect(result.out).toContain("Waiting for the panel...");
    expect(result.out).toContain("Connected to http://panel.test. 1 applications visible.");
    expect(result.out).not.toContain("enerthya_login_key");
    expect(result.err).not.toContain("enerthya_login_key");

    const token = seen.find((entry) => entry.url === "http://panel.test/api/cli/token");
    expect(token).toBeDefined();
    expect(token?.init?.method).toBe("POST");
    expect(headersOf(token?.init)["content-type"]).toBe("application/json");
    expect(headersOf(token?.init).accept).toBe("application/json");
    expect(JSON.parse(String(token?.init?.body))).toEqual({ code: "login-code" });

    const mcp = seen.find((entry) => entry.url === "http://panel.test/api/mcp");
    expect(headersOf(mcp?.init).authorization).toBe("Bearer enerthya_login_key");

    await expect(readConnection(result.env)).resolves.toEqual({
      url: "http://panel.test",
      key: "enerthya_login_key",
    });
  });

  it("rejects a callback whose state does not match without exchanging the code", async () => {
    const seen: SeenRequest[] = [];
    const result = await runLogin(fakePanel({ seen }), (callback) => {
      const target = new URL(callback);
      target.searchParams.set("code", "login-code");
      target.searchParams.set("state", "A".repeat(43));
      return target.toString();
    });

    expect(result.code).toBe(1);
    expect(result.err).toContain("did not match");
    expect(result.response.status).toBe(400);
    expect(seen).toEqual([]);
    await expect(readConnection(result.env)).rejects.toThrow("Not connected to a panel.");
  });

  it("rejects a callback with no code", async () => {
    const seen: SeenRequest[] = [];
    const result = await runLogin(fakePanel({ seen }), (callback, state) => {
      const target = new URL(callback);
      target.searchParams.set("state", state);
      return target.toString();
    });

    expect(result.code).toBe(1);
    expect(result.err).toContain("did not send a login code");
    expect(result.response.status).toBe(400);
    expect(seen).toEqual([]);
    await expect(readConnection(result.env)).rejects.toThrow("Not connected to a panel.");
  });

  it("reports a refused login code and writes no config", async () => {
    const seen: SeenRequest[] = [];
    const panelFetch = fakePanel({
      seen,
      token: () =>
        new Response(
          JSON.stringify({ error: "This login code is unknown, expired or already used." }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
    });
    const result = await runLogin(panelFetch, (callback, state) => {
      const target = new URL(callback);
      target.searchParams.set("code", "login-code");
      target.searchParams.set("state", state);
      return target.toString();
    });

    expect(result.code).toBe(1);
    expect(result.err).toContain("This login code is unknown, expired or already used.");
    expect(seen.map((entry) => entry.url)).toEqual(["http://panel.test/api/cli/token"]);
    await expect(readConnection(result.env)).rejects.toThrow("Not connected to a panel.");
  });

  it("refuses a path-prefixed panel address without starting a listener", async () => {
    const home = await mkdtemp(join(tmpdir(), "enerthya-cli-"));
    const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, "config") };
    const out: string[] = [];
    const err: string[] = [];
    const seen: SeenRequest[] = [];
    const code = await runCli(["login", "http://panel.test/panel"], {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      env,
      fetch: fakePanel({ seen }),
    });

    expect(code).toBe(1);
    const stderr = err.join("\n");
    expect(stderr).toContain("The panel login needs the panel address without a path.");
    expect(stderr).toContain("hint: Use the address that opens the panel at its root.");
    expect(out).toEqual([]);
    expect(seen).toEqual([]);
    await expect(readConnection(env)).rejects.toThrow("Not connected to a panel.");
  });

  it("refuses a bad panel address without starting a listener", async () => {
    const home = await mkdtemp(join(tmpdir(), "enerthya-cli-"));
    const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, "config") };
    const out: string[] = [];
    const err: string[] = [];
    const seen: SeenRequest[] = [];
    const code = await runCli(["login", "panel.test"], {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      env,
      fetch: fakePanel({ seen }),
    });

    expect(code).toBe(1);
    const stderr = err.join("\n");
    expect(stderr).toContain("That is not a valid panel address.");
    expect(stderr).toContain("Example: enerthya-host connect http://127.0.0.1:8420 <key>");
    expect(out).toEqual([]);
    expect(seen).toEqual([]);
    await expect(readConnection(env)).rejects.toThrow("Not connected to a panel.");
  });
});
