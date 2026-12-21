import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readConnection, writeConnection } from "../src/config";
import { runCli } from "../src/index";
import { renderJson, table } from "../src/render";

type Route = unknown | { text: string } | { error: string } | { texts: string[] };

function panel(routes: Record<string, Route>, seen: unknown[] = []): typeof fetch {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    seen.push(body.params);
    const route = routes[body.params.name];
    if (route && typeof route === "object" && "error" in route) {
      const message = {
        jsonrpc: "2.0",
        id: body.id,
        error: { code: -32602, message: route.error },
      };
      return new Response(`event: message\ndata: ${JSON.stringify(message)}\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    }
    let content: { type: "text"; text: string }[];
    if (route && typeof route === "object" && "texts" in route) {
      const texts = (route as { texts: string[] }).texts;
      content = texts.map((text) => ({ type: "text", text }));
    } else if (route && typeof route === "object" && "text" in route) {
      content = [{ type: "text", text: (route as { text: string }).text }];
    } else {
      content = [{ type: "text", text: JSON.stringify(route) }];
    }
    const message = { jsonrpc: "2.0", id: body.id, result: { content, isError: false } };
    return new Response(`event: message\ndata: ${JSON.stringify(message)}\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  }) as typeof fetch;
}

async function run(argv: string[], routes: Record<string, Route>) {
  const home = await mkdtemp(join(tmpdir(), "enerthya-cli-"));
  const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, "config") };
  if (!argv.includes("connect")) {
    await writeConnection({ url: "http://panel.test", key: "enerthya_key" }, env);
  }
  const out: string[] = [];
  const err: string[] = [];
  const seen: unknown[] = [];
  const code = await runCli(argv, {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    env,
    fetch: panel(routes, seen),
  });
  return { code, out: out.join("\n"), err: err.join("\n"), seen };
}

const apps = [
  {
    id: "a1",
    name: "Example app",
    project: "Web",
    environment: "production",
    kind: "docker",
    source: "https://github.com/example/app (main)",
    server: "this machine",
    lastDeployment: { id: "d1", status: "running", createdAt: "2026-12-17T10:00:00Z" },
    runningDeployment: { id: "d1", status: "running", createdAt: "2026-12-17T10:00:00Z" },
  },
];

const exampleApp = {
  id: "a1",
  name: "Example app",
  project: "Web",
  environment: "production",
  kind: "docker",
  source: "https://github.com/example/app (main)",
  server: "this machine",
};

const exampleDeployment = {
  id: "d1",
  application: "Example app",
  applicationId: "a1",
  project: "Web",
  environment: "production",
  status: "running",
  error: null,
  commit: "abc123",
  rollbackOf: null,
  server: "this machine",
  createdAt: "2026-12-17T10:00:00Z",
  startedAt: "2026-12-17T10:00:01Z",
  finishedAt: null,
  services: [{ service: "web", status: "running", error: null }],
};

function argsOf(seen: unknown[], tool: string): unknown {
  const call = seen.find(
    (entry) =>
      typeof entry === "object" &&
      entry !== null &&
      "name" in entry &&
      (entry as { name: string }).name === tool,
  ) as { arguments: unknown } | undefined;
  return call?.arguments;
}

describe("table and renderJson", () => {
  it("pads columns to the widest cell with two spaces and no trailing spaces", () => {
    expect(
      table(
        ["ID", "NAME"],
        [
          ["a1", "Example app"],
          ["b2", "Web"],
        ],
      ),
    ).toBe("ID  NAME\na1  Example app\nb2  Web");
  });

  it("renders JSON with two-space indentation", () => {
    expect(renderJson({ a: 1 })).toBe('{\n  "a": 1\n}');
  });
});

describe("panel commands", () => {
  it("1. prints the applications table and its JSON form", async () => {
    const human = await run(["apps"], { list_applications: apps });
    expect(human.code).toBe(0);
    expect(human.out.split("\n")[0]?.startsWith("ID  NAME")).toBe(true);
    expect(human.out).toContain("a1");
    expect(human.out).toContain("Example app");
    expect(human.out).toContain("Web");
    expect(human.out).toContain("production");
    expect(human.out).toContain("running");

    const json = await run(["apps", "--json"], { list_applications: apps });
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out)).toEqual(apps);
  });

  it("2. says when there are no applications", async () => {
    const result = await run(["apps"], { list_applications: [] });
    expect(result.code).toBe(0);
    expect(result.out).toBe("No applications.");
  });

  it("3. resolves an application by name and reports a missing one", async () => {
    const result = await run(["app", "Example app"], {
      list_applications: [{ id: "a1", name: "Example app" }],
      get_application: {
        ...exampleApp,
        domains: [],
        variables: [],
        latestDeployments: [],
      },
    });
    expect(result.code).toBe(0);
    expect(result.out).toContain("Name: Example app");
    expect(argsOf(result.seen, "get_application")).toEqual({ application_id: "a1" });

    const missing = await run(["app", "Nope"], {
      list_applications: [{ id: "a1", name: "Example app" }],
    });
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('There is no application called "Nope".');
    expect(missing.err).toContain("Run: enerthya-host apps");
  });

  it("4. reads a deployment with its services and log", async () => {
    const log = "build started\nbuild finished";
    const routes = {
      get_deployment: { texts: [JSON.stringify(exampleDeployment), log] },
    };
    const result = await run(["deployment", "d1", "--lines", "40"], routes);
    expect(result.code).toBe(0);
    expect(argsOf(result.seen, "get_deployment")).toEqual({
      deployment_id: "d1",
      log_lines: 40,
    });
    expect(result.out).toContain("Services");
    expect(result.out).toContain("web");
    expect(result.out).toContain("build started");
    expect(result.out).toContain("build finished");

    const json = await run(["deployment", "d1", "--lines", "40", "--json"], routes);
    expect(json.code).toBe(0);
    const parsed = JSON.parse(json.out) as { log?: unknown };
    expect(parsed.log).toBe(log);
  });

  it("5. prints application output raw or as JSON", async () => {
    const routes = {
      list_applications: [{ id: "a1", name: "Example app" }],
      read_application_output: { text: "line one\nline two" },
    };
    const human = await run(["logs", "Example app", "--lines", "20"], routes);
    expect(human.code).toBe(0);
    expect(human.out).toBe("line one\nline two");
    expect(argsOf(human.seen, "read_application_output")).toEqual({
      application_id: "a1",
      lines: 20,
    });

    const json = await run(["logs", "Example app", "--lines", "20", "--json"], routes);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out)).toEqual({ text: "line one\nline two" });
  });

  it("6. explains a key that cannot deploy", async () => {
    const result = await run(["deploy", "Example app"], {
      list_applications: [{ id: "a1", name: "Example app" }],
      deploy_application: { error: "Tool deploy_application not found" },
    });
    expect(result.code).toBe(1);
    expect(result.err).toContain("This access key cannot deploy or roll back.");
    expect(result.err).toContain("Can deploy and roll back");
  });

  it("7. queues a deployment and prints the next step", async () => {
    const queued = {
      deployment: "d9",
      status: "queued",
      next: "Read it with get_deployment.",
    };
    const routes = {
      list_applications: [{ id: "a1", name: "Example app" }],
      deploy_application: queued,
    };
    const human = await run(["deploy", "Example app"], routes);
    expect(human.code).toBe(0);
    expect(human.out).toBe("Deployment d9 queued.\n\nRead it with get_deployment.");

    const json = await run(["deploy", "Example app", "--json"], routes);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.out)).toEqual(queued);
  });

  it("8. resolves a database and lists its backups", async () => {
    const backup = {
      id: "b1",
      status: "verified",
      destination: "s3://bucket/db",
      sizeBytes: 1024,
      verifiedAt: "2026-12-17T10:00:00Z",
      error: null,
      createdAt: "2026-12-17T09:00:00Z",
    };
    const result = await run(["backups", "Example db", "--limit", "5"], {
      list_databases: [{ id: "db1", name: "Example db" }],
      list_backups: [backup],
    });
    expect(result.code).toBe(0);
    expect(argsOf(result.seen, "list_backups")).toEqual({ database_id: "db1", limit: 5 });
    expect(result.out).toContain("b1");
    expect(result.out).toContain("verified");
  });

  it("9. reports an unauthorized key with its hint", async () => {
    const home = await mkdtemp(join(tmpdir(), "enerthya-cli-"));
    const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, "config") };
    await writeConnection({ url: "http://panel.test", key: "enerthya_key" }, env);
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(["apps"], {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      env,
      fetch: (async () =>
        new Response(
          JSON.stringify({
            error: "invalid_token",
            error_description: "This access key is unknown, expired or removed.",
          }),
          { status: 401, headers: { "content-type": "application/json" } },
        )) as typeof fetch,
    });
    expect(code).toBe(1);
    expect(out).toEqual([]);
    const stderr = err.join("\n");
    expect(stderr).toContain("This access key is unknown, expired or removed.");
    expect(stderr).toContain("hint: Create a key in the panel under Access keys.");
  });

  it("10. connects with the trimmed key, writes the config and prints the count", async () => {
    const home = await mkdtemp(join(tmpdir(), "enerthya-cli-"));
    const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, "config") };
    const inner = panel({ list_applications: [{ id: "a1", name: "Web" }] });
    let authorization: string | undefined;
    let params: unknown;
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      authorization = (init?.headers as Record<string, string> | undefined)?.authorization;
      params = JSON.parse(String(init?.body)).params;
      return inner(url, init);
    }) as typeof fetch;
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(["connect", "http://panel.test/", " enerthya_k "], {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      env,
      fetch: fetchImpl,
    });
    expect(code).toBe(0);
    expect(params).toEqual({ name: "list_applications", arguments: {} });
    expect(authorization).toBe("Bearer enerthya_k");
    const stdout = out.join("\n");
    expect(stdout).toBe("Connected to http://panel.test. 1 applications visible.");
    expect(stdout).not.toContain("enerthya_k");
    expect(err.join("\n")).not.toContain("enerthya_k");
    await expect(readConnection(env)).resolves.toEqual({
      url: "http://panel.test",
      key: "enerthya_k",
    });
  });

  it("12. resolves an application and lists its backups", async () => {
    const backup = {
      id: "b1",
      applicationId: "a1",
      status: "verified",
      destination: "s3://bucket/app",
      sizeBytes: 2048,
      verifiedAt: "2026-12-17T10:00:00Z",
      restoreState: null,
      restoredAt: null,
      restoreNote: null,
      error: null,
      createdAt: "2026-12-17T09:00:00Z",
    };
    const result = await run(["app-backups", "Example app", "--limit", "5"], {
      list_applications: [{ id: "a1", name: "Example app" }],
      list_application_backups: [backup],
    });
    expect(result.code).toBe(0);
    expect(argsOf(result.seen, "list_application_backups")).toEqual({
      application_id: "a1",
      limit: 5,
    });
    expect(result.out).toContain("b1");
    expect(result.out).toContain("verified");
  });

  it("13. queues a restore from a backup id with --confirm", async () => {
    const result = await run(["restore-backup", "b1", "--confirm", "--json"], {
      restore_application_backup: {
        id: "b1",
        restoreState: "queued",
        next: "Read it with app-backups --json.",
      },
    });
    expect(result.code).toBe(0);
    expect(argsOf(result.seen, "restore_application_backup")).toEqual({
      backup_id: "b1",
      confirm: true,
    });
    expect(JSON.parse(result.out)).toMatchObject({ id: "b1", restoreState: "queued" });
  });

  it("14. refuses a restore without --confirm", async () => {
    const result = await run(["restore-backup", "b1"], {
      restore_application_backup: {
        id: "b1",
        restoreState: "queued",
      },
    });
    expect(result.code).toBe(1);
    expect(result.err).toContain("--confirm");
    expect(
      result.seen.some(
        (entry) =>
          typeof entry === "object" &&
          entry !== null &&
          (entry as { name?: string }).name === "restore_application_backup",
      ),
    ).toBe(false);
  });

  it("15. queues a backup drill without a confirm flag", async () => {
    const result = await run(["drill-backup", "b1", "--json"], {
      drill_application_backup: {
        id: "b1",
        drillState: "queued",
        next: "Read it with app-backups --json.",
      },
    });
    expect(result.code).toBe(0);
    expect(argsOf(result.seen, "drill_application_backup")).toEqual({ backup_id: "b1" });
    expect(JSON.parse(result.out)).toMatchObject({ id: "b1", drillState: "queued" });
  });

  it("11. prints the help text", async () => {
    const result = await run(["help"], {});
    expect(result.code).toBe(0);
    expect(result.out).toContain("enerthya-host — companion CLI for an Enerthya Host panel");
  });
});
