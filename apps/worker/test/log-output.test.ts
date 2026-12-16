import { beforeEach, describe, expect, it, vi } from "vitest";

type Sent = { channel: string; message: Record<string, unknown> };

const state = vi.hoisted(() => ({
  sent: [] as { channel: string; message: Record<string, unknown> }[],
  /** Called before each message is accepted. */
  accept: (async () => undefined) as (message: Record<string, unknown>) => Promise<void>,
  connect: (async () => ({ client: {} })) as () => Promise<{ client: unknown }>,
  request: (_payload: string): void => undefined,
  print: (_line: string): void => {
    throw new Error("nothing is being followed yet");
  },
  end: (): void => undefined,
  starts: 0,
}));

vi.mock("../src/log", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  notifyChannel: async (_db: unknown, channel: string, payload: string) => {
    const message = JSON.parse(payload) as Sent["message"];
    await state.accept(message);
    state.sent.push({ channel, message });
  },
  listenToChannel: (_url: string, _channel: string, onMessage: (payload: string) => void) => {
    state.request = onMessage;
    return { ready: Promise.resolve(), close: async () => undefined };
  },
  selectDeploymentContainer: async (_db: unknown, id: string) => ({
    deploymentId: id,
    containerId: "c1",
    status: "running",
  }),
}));
vi.mock("../src/server-runtime", () => ({ connectContainerHost: () => state.connect() }));
vi.mock("@enerthya/core/runtime", async (original) => ({
  ...(await original<typeof import("@enerthya/core/runtime")>()),
  streamContainerLogs: (
    _client: unknown,
    _id: string,
    onLine: (line: string) => void,
    options?: { onEnd?: () => void },
  ) => {
    state.starts += 1;
    state.print = onLine;
    state.end = options?.onEnd ?? (() => undefined);
    return () => {
      state.end();
    };
  },
}));

import { startLogServer } from "../src/log-server";
import { createOrderedNotifier } from "../src/ordered-notifier";

const lines = () => state.sent.map((entry) => entry.message.line as string);

describe("what a container prints, on its way to the panel", () => {
  beforeEach(() => {
    state.sent.length = 0;
    state.accept = async () => undefined;
    state.connect = async () => ({ client: {} });
    state.end = () => undefined;
    state.starts = 0;
  });

  it("keeps the order even when an earlier message takes longer", async () => {
    state.accept = (message) =>
      new Promise((resolve) => setTimeout(resolve, message.n === 1 ? 20 : 0));
    const output = createOrderedNotifier({} as never, "container_log");
    for (const n of [1, 2, 3]) void output.send({ n });
    expect(output.waiting()).toBe(3);
    await output.settled();
    expect(state.sent.map((entry) => entry.message.n)).toEqual([1, 2, 3]);
    expect(output.waiting()).toBe(0);
  });

  it("goes on after a message Postgres refuses, without an unhandled rejection", async () => {
    state.accept = async (message) => {
      if (message.n === 1) throw new Error("payload string too long");
    };
    const output = createOrderedNotifier({} as never, "container_log");
    await expect(output.send({ n: 1 })).resolves.toBeUndefined();
    await output.send({ n: 2 });
    expect(state.sent.map((entry) => entry.message.n)).toEqual([2]);
  });

  it("skips what it cannot keep up with, and says how much and where", async () => {
    startLogServer("postgres://unused");
    state.request("d-flood");
    await vi.waitFor(() => state.print("first"));
    await vi.waitFor(() => expect(lines()).toContain("first"));

    for (let n = 1; n <= 1500; n += 1) state.print(`line ${n}`);
    await vi.waitFor(() => expect(lines().at(-1)).toContain("lines skipped"));
    state.print("after");
    await vi.waitFor(() => expect(lines().at(-1)).toBe("after"));

    expect(lines()).toHaveLength(1 + 1000 + 1 + 1);
    expect(lines().at(-3)).toBe("line 1000");
    expect(lines().at(-2)).toContain("500 lines skipped");
  });

  it("releases the follower slot when the stream ends so a reconnect starts again", async () => {
    startLogServer("postgres://unused");
    state.request("d-retry");
    await vi.waitFor(() => expect(state.starts).toBe(1));

    state.request("d-retry");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(state.starts).toBe(1);

    state.print("[enerthya] container log stream lost: SSH dropped");
    state.end();
    state.request("d-retry");
    await vi.waitFor(() => expect(state.starts).toBe(2));

    state.print("back online");
    await vi.waitFor(() => expect(lines().at(-1)).toBe("back online"));
  });

  it("ignores concurrent requests for the same deployment while connecting", async () => {
    let releaseConnect!: (value: { client: unknown }) => void;
    state.connect = () =>
      new Promise<{ client: unknown }>((resolve) => {
        releaseConnect = resolve;
      });

    startLogServer("postgres://unused");
    state.request("d-race");
    state.request("d-race");
    await vi.waitFor(() => expect(releaseConnect).toBeTypeOf("function"));

    releaseConnect({ client: {} });
    await vi.waitFor(() => expect(state.starts).toBe(1));
  });
});
