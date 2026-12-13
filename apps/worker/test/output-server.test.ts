import type { OutputReply } from "@enerthya/core/output-request";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  replies: [] as unknown[],
  ask: (_payload: string): void => undefined,
  containerId: "c1" as string | null,
  lines: [] as string[],
  tail: vi.fn(),
}));

vi.mock("../src/log", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  notifyChannel: async (_db: unknown, _channel: string, payload: string) => {
    if (Buffer.byteLength(payload) >= 8000) throw new Error("payload string too long");
    state.replies.push(JSON.parse(payload));
  },
  listenToChannel: (_url: string, _channel: string, onMessage: (payload: string) => void) => {
    state.ask = onMessage;
    return { ready: Promise.resolve(), close: async () => undefined };
  },
  selectDeploymentContainer: async () => ({ containerId: state.containerId }),
}));
vi.mock("../src/server-runtime", () => ({ connectContainerHost: async () => ({ client: {} }) }));
vi.mock("@enerthya/core/runtime", async (original) => ({
  ...(await original<typeof import("@enerthya/core/runtime")>()),
  tailContainer: async (_client: unknown, _id: string, options: { lines: number }) => {
    state.tail(options);
    return state.lines.slice(-options.lines);
  },
}));

import { startOutputServer } from "../src/output-server";

async function ask(lines: number): Promise<OutputReply[]> {
  state.ask(JSON.stringify({ id: "r1", deploymentId: "d1", lines }));
  const replies = state.replies as OutputReply[];
  await vi.waitFor(() =>
    expect(replies.some((reply) => reply.done || reply.error !== undefined)).toBe(true),
  );
  return replies;
}

describe("one answer with the last lines of a container", () => {
  beforeEach(() => {
    state.replies.length = 0;
    state.containerId = "c1";
    state.lines = [];
    state.tail.mockClear();
    startOutputServer("postgres://unused");
  });

  it("arrives whole and in order, however many notifications it takes", async () => {
    state.lines = Array.from({ length: 300 }, (_, n) => `${n} \u0007${"é".repeat(60)}`);
    const replies = await ask(300);
    expect(replies.length).toBeGreaterThan(3);
    expect(replies.map((reply) => reply.text ?? "").join("")).toBe(state.lines.join("\n"));
    expect(replies.at(-1)).toEqual({ id: "r1", done: true, omitted: 0 });
  });

  it("is bounded whatever was asked, and says what it left out", async () => {
    state.lines = Array.from({ length: 500 }, () => "x".repeat(1000));
    const replies = await ask(1_000_000);
    expect(state.tail).toHaveBeenCalledWith(expect.objectContaining({ lines: 500 }));
    const text = replies.map((reply) => reply.text ?? "").join("");
    expect(text.length).toBeLessThanOrEqual(40_000);
    expect(replies.at(-1)?.omitted).toBe(500 - text.split("\n").length);
  });

  it("says so when there is no container", async () => {
    state.containerId = null;
    expect(await ask(10)).toEqual([{ id: "r1", error: "There is no container to read." }]);
  });
});
