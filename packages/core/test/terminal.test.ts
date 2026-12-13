import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { openTerminal } from "../src/runtime";

function shell() {
  const stream = new PassThrough();
  const start = vi.fn(async () => stream);
  const client = {
    getContainer: () => ({ exec: async () => ({ start, resize: async () => undefined }) }),
  };
  return { stream, start, client: client as never };
}

describe("openTerminal", () => {
  it("asks for an unframed stream, so no header reaches the screen", async () => {
    const { client, start } = shell();
    await openTerminal(client, "c1", { cols: 80, rows: 24, onData: () => undefined });
    expect(start).toHaveBeenCalledWith({ hijack: true, stdin: true, Tty: true });
  });

  it("hands over one chunk at a time, with no character cut between two", async () => {
    const { client, stream } = shell();
    const seen: string[] = [];
    let busy = 0;
    let overlapped = false;
    const ended = new Promise<void>((resolve) => {
      void openTerminal(client, "c1", {
        cols: 80,
        rows: 24,
        onData: async (text) => {
          busy += 1;
          if (busy > 1) overlapped = true;
          await new Promise((done) => setTimeout(done, 5));
          seen.push(text);
          busy -= 1;
        },
        onExit: resolve,
      });
    });
    const accent = Buffer.from("é");
    stream.write(Buffer.concat([Buffer.from("caf"), accent.subarray(0, 1)]));
    await new Promise((done) => setTimeout(done, 1));
    stream.write(accent.subarray(1));
    stream.end(" done");
    await ended;
    expect(seen.join("")).toBe("café done");
    expect(overlapped).toBe(false);
  });

  it("reports the end when the panel closes the shell", async () => {
    const { client } = shell();
    const onExit = vi.fn();
    const session = await openTerminal(client, "c1", {
      cols: 80,
      rows: 24,
      onData: () => undefined,
      onExit,
    });
    session.close();
    await vi.waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
  });
});
