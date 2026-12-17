import { z } from "zod";
import type { Connection } from "./config";

export type Fetch = typeof fetch;

export type ToolOutcome =
  | { ok: true; texts: string[]; data: unknown }
  | {
      ok: false;
      message: string;
      kind: "refused" | "unauthorized" | "unavailable" | "tool-missing";
    };

export function parseSseEvents(body: string): unknown[] {
  const events: unknown[] = [];
  const blocks = body.replace(/\r\n?/g, "\n").split("\n\n");
  for (const block of blocks) {
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const value = line.slice(5);
      data.push(value.startsWith(" ") ? value.slice(1) : value);
    }
    if (data.length === 0) continue;
    try {
      events.push(JSON.parse(data.join("\n")));
    } catch {
      // Skip an event whose data is not JSON.
    }
  }
  return events;
}

const defaultUnauthorized = "This access key is unknown, expired or removed.";
const unreadableAnswer = "The panel sent an answer this CLI does not understand.";

const unauthorizedSchema = z.object({ error_description: z.string().optional() });

const rpcErrorSchema = z.object({ error: z.object({ message: z.string() }) });

const rpcResultSchema = z.object({
  result: z.object({
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
    isError: z.boolean().optional(),
  }),
});

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class McpClient {
  private nextId = 0;
  private readonly fetchImpl: Fetch;

  constructor(
    private readonly connection: Connection,
    fetchImpl?: Fetch,
  ) {
    this.fetchImpl = fetchImpl ?? fetch;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const id = ++this.nextId;
    const url = `${this.connection.url}/api/mcp`;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.connection.key}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
    } catch (error) {
      return {
        ok: false,
        kind: "unavailable",
        message: `Could not reach ${this.connection.url}: ${errorMessage(error)}`,
      };
    }

    if (response.status === 401) {
      let message = defaultUnauthorized;
      try {
        const parsed = unauthorizedSchema.safeParse(await response.json());
        if (parsed.success && parsed.data.error_description) {
          message = parsed.data.error_description;
        }
      } catch {
        // A body that is not JSON keeps the fallback sentence.
      }
      return { ok: false, kind: "unauthorized", message };
    }

    if (!response.ok) {
      return {
        ok: false,
        kind: "unavailable",
        message: `The panel answered ${response.status}.`,
      };
    }

    let payloads: unknown[];
    try {
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.toLowerCase().includes("text/event-stream")) {
        payloads = parseSseEvents(await response.text());
      } else {
        payloads = [await response.json()];
      }
    } catch {
      return { ok: false, kind: "unavailable", message: unreadableAnswer };
    }

    const objects = payloads.filter(isRecord);
    const message =
      objects.find((object) => object.id === id) ?? (objects.length === 1 ? objects[0] : undefined);
    if (!message) {
      return { ok: false, kind: "unavailable", message: unreadableAnswer };
    }

    if (message.error !== undefined) {
      const parsedError = rpcErrorSchema.safeParse(message);
      if (!parsedError.success) {
        return { ok: false, kind: "unavailable", message: unreadableAnswer };
      }
      const errorText = parsedError.data.error.message;
      const toolMissing = /tool/i.test(errorText) && /not found/i.test(errorText);
      return {
        ok: false,
        kind: toolMissing ? "tool-missing" : "unavailable",
        message: errorText,
      };
    }

    const parsedResult = rpcResultSchema.safeParse(message);
    if (!parsedResult.success) {
      return { ok: false, kind: "unavailable", message: unreadableAnswer };
    }

    const { content, isError } = parsedResult.data.result;
    if (isError) {
      const first = content[0];
      if (!first) {
        return { ok: false, kind: "unavailable", message: unreadableAnswer };
      }
      return { ok: false, kind: "refused", message: first.text };
    }

    const texts = content.map((item) => item.text);
    let data: unknown = null;
    if (texts.length > 0) {
      try {
        data = JSON.parse(texts[0]);
      } catch {
        data = null;
      }
    }
    return { ok: true, texts, data };
  }
}
