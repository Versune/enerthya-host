import { describe, expect, it, vi } from "vitest";
import { McpClient, parseSseEvents } from "../src/mcp";

const connection = { url: "http://panel.test", key: "enerthya_key" };

function sse(payloads: (unknown | string)[]): Response {
  const body = payloads
    .map((p) => `event: message\ndata: ${typeof p === "string" ? p : JSON.stringify(p)}\n\n`)
    .join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

const answer = (id: number, content: unknown[], isError = false) => ({
  jsonrpc: "2.0",
  id,
  result: { content, isError },
});

describe("parseSseEvents", () => {
  it("joins multi-line data payloads and skips unparsable events", () => {
    const body = 'event: message\ndata: {"a":\ndata: 1}\n\ndata: nope\n\ndata: {"b":2}\n\n';
    expect(parseSseEvents(body)).toEqual([{ a: 1 }, { b: 2 }]);
  });
});

describe("McpClient.callTool", () => {
  it("posts tools/call to /api/mcp with the bearer key and both accepted types", async () => {
    const fetchImpl = vi.fn(async () =>
      sse([answer(1, [{ type: "text", text: JSON.stringify([{ id: "a1", name: "Web" }]) }])]),
    ) as unknown as typeof fetch;
    const client = new McpClient(connection, fetchImpl);

    const outcome = await client.callTool("list_applications", {});

    expect(outcome).toEqual({
      ok: true,
      texts: [JSON.stringify([{ id: "a1", name: "Web" }])],
      data: [{ id: "a1", name: "Web" }],
    });
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("http://panel.test/api/mcp");
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("Bearer enerthya_key");
    expect(init.headers.accept).toBe("application/json, text/event-stream");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_applications", arguments: {} },
    });
  });

  it("picks the message with the request id among events and across split lines", async () => {
    const other = answer(99, [{ type: "text", text: JSON.stringify([{ id: "other" }]) }]);
    const mine = [
      '{"jsonrpc":"2.0","id":1,',
      '"result":{"content":[{"type":"text","text":"[]"}],"isError":false}}',
    ];
    const body =
      `event: message\ndata: ${JSON.stringify(other)}\n\n` +
      `event: message\ndata: ${mine[0]}\ndata: ${mine[1]}\n\n`;
    const fetchImpl = vi.fn(
      async () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
    ) as unknown as typeof fetch;

    await expect(
      new McpClient(connection, fetchImpl).callTool("list_domains", {}),
    ).resolves.toEqual({
      ok: true,
      texts: ["[]"],
      data: [],
    });
  });

  it("reports a refusal with the panel's sentence", async () => {
    const fetchImpl = vi.fn(async () =>
      sse([answer(1, [{ type: "text", text: "There is no application with this id." }], true)]),
    ) as unknown as typeof fetch;

    await expect(
      new McpClient(connection, fetchImpl).callTool("get_application", { application_id: "x" }),
    ).resolves.toEqual({
      ok: false,
      kind: "refused",
      message: "There is no application with this id.",
    });
  });

  it("reports 401 with the server's description", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: "invalid_token",
            error_description: "This access key is unknown, expired or removed.",
          }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
    ) as unknown as typeof fetch;

    await expect(
      new McpClient(connection, fetchImpl).callTool("list_domains", {}),
    ).resolves.toEqual({
      ok: false,
      kind: "unauthorized",
      message: "This access key is unknown, expired or removed.",
    });
  });

  it("maps an unknown-tool error to tool-missing", async () => {
    const fetchImpl = vi.fn(async () =>
      sse([
        {
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32602, message: "Tool deploy_application not found" },
        },
      ]),
    ) as unknown as typeof fetch;

    await expect(
      new McpClient(connection, fetchImpl).callTool("deploy_application", { application_id: "x" }),
    ).resolves.toEqual({
      ok: false,
      kind: "tool-missing",
      message: "Tool deploy_application not found",
    });
  });

  it("treats a network failure and a 500 as unavailable", async () => {
    const failing = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(
      new McpClient(connection, failing).callTool("list_domains", {}),
    ).resolves.toMatchObject({
      ok: false,
      kind: "unavailable",
    });

    const broken = vi.fn(
      async () => new Response("boom", { status: 500 }),
    ) as unknown as typeof fetch;
    await expect(new McpClient(connection, broken).callTool("list_domains", {})).resolves.toEqual({
      ok: false,
      kind: "unavailable",
      message: "The panel answered 500.",
    });
  });
});
