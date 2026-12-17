import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  containerName,
  describeRuntime,
  isHealthy,
  portBindings,
  pullImage,
  streamContainerLogs,
  waitForHealthy,
} from "../src/runtime";

describe("describeRuntime", () => {
  it("names a Unix socket and tells Podman from Docker", () => {
    expect(describeRuntime({ socketPath: "/var/run/docker.sock" })).toEqual({
      address: "/var/run/docker.sock",
      kind: "docker",
    });
    expect(describeRuntime({ socketPath: "/run/user/1000/podman/podman.sock" })).toEqual({
      address: "/run/user/1000/podman/podman.sock",
      kind: "podman",
    });
  });

  it("names a TCP endpoint", () => {
    expect(describeRuntime({ host: "10.0.0.5", port: 2375 })).toEqual({
      address: "10.0.0.5:2375",
      kind: "docker",
    });
  });
});

describe("containerName", () => {
  it("builds a stable name from the slug and the deployment", () => {
    expect(containerName("my-app", "12345678-90ab-cdef-1234-567890abcdef")).toBe(
      "enerthya-my-app-12345678",
    );
  });

  it("keeps the name legal when the slug is not", () => {
    expect(containerName("App__With Spaces", "abcdefgh-0000")).toBe(
      "enerthya-app-with-spaces-abcdefgh",
    );
    expect(containerName("!!!", "abcdefgh-0000")).toBe("enerthya-app-abcdefgh");
  });

  it("does not exceed the length a container name tolerates", () => {
    const name = containerName("x".repeat(120), "abcdefgh-0000");
    expect(name.length).toBeLessThanOrEqual(58);
  });
});

describe("portBindings", () => {
  it("binds every published port to loopback", () => {
    // A public binding would let the container be reached without TLS, past
    // the proxy that dials 127.0.0.1.
    expect(portBindings(3000)).toEqual({
      "3000/tcp": [{ HostIp: "127.0.0.1", HostPort: "" }],
    });
  });
});

describe("isHealthy", () => {
  it("accepts only 2xx", () => {
    expect(isHealthy(200)).toBe(true);
    expect(isHealthy(204)).toBe(true);
    expect(isHealthy(301)).toBe(false);
    expect(isHealthy(404)).toBe(false);
    expect(isHealthy(500)).toBe(false);
  });
});

describe("waitForHealthy", () => {
  const withServer = async (
    handler: (request: IncomingMessage, response: ServerResponse) => void,
    run: (url: string) => Promise<void>,
  ) => {
    const server = createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    try {
      await run(`http://127.0.0.1:${port}/`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };

  it("keeps polling a 404 and passes on the first 200", async () => {
    let hits = 0;
    await withServer(
      (_request, response) => {
        hits += 1;
        response.writeHead(hits === 1 ? 404 : 200).end("ok");
      },
      async (url) => {
        await waitForHealthy(url, { timeoutMs: 3_000, intervalMs: 20 });
      },
    );
    expect(hits).toBe(2);
  });

  it("does not follow a redirect to some other page", async () => {
    await withServer(
      (_request, response) => {
        response.writeHead(302, { location: "/sign-in" }).end();
      },
      async (url) => {
        await expect(waitForHealthy(url, { timeoutMs: 400, intervalMs: 50 })).rejects.toThrow(
          "HTTP 302",
        );
      },
    );
  });

  it("stops waiting for an application that only restarts", async () => {
    let restarts = 0;
    await expect(
      // Nothing listens here, which is what a crashed application looks like.
      waitForHealthy("http://127.0.0.1:9/", {
        timeoutMs: 10_000,
        intervalMs: 5,
        restarts: async () => ++restarts,
      }),
    ).rejects.toThrow("the application restarted 8 times without answering");
  });

  it("names the timeout it was given", async () => {
    await withServer(
      (_request, response) => {
        response.writeHead(500).end();
      },
      async (url) => {
        await expect(waitForHealthy(url, { timeoutMs: 1_200, intervalMs: 50 })).rejects.toThrow(
          "did not pass within 1s",
        );
      },
    );
  });
});

describe("pullImage", () => {
  const refuses = (message: string) =>
    ({ pull: async () => Promise.reject(new Error(message)) }) as never;

  it.each([
    [
      '(HTTP code 500) server error - Get "http://127.0.0.1:9/v2/": dial tcp 127.0.0.1:9: connect: connection refused ',
      "The registry did not answer.",
    ],
    [
      "(HTTP code 404) no such image - pull access denied for nope, repository does not exist",
      "It does not exist, or it is private.",
    ],
    ["(HTTP code 500) server error - no space left on device", "no space left on device"],
  ])("says why in words: %s", async (raw, expected) => {
    const failure = await pullImage(refuses(raw), "shop:1").catch((error: Error) => error.message);
    expect(failure).toContain(`Could not download the image shop:1. ${expected}`);
    expect(failure).not.toContain("HTTP code");
  });

  it("sends registry credentials to the daemon when auth is given", async () => {
    const pull = vi.fn(async () => ({}));
    const client = {
      pull,
      modem: { followProgress: (_: unknown, done: () => void) => done() },
    } as never;
    await pullImage(client, "ghcr.io/owner/app:1", {
      username: "bot",
      password: "token",
      serveraddress: "ghcr.io",
    });
    expect(pull).toHaveBeenCalledWith("ghcr.io/owner/app:1", {
      authconfig: { username: "bot", password: "token", serveraddress: "ghcr.io" },
    });
  });

  it("explains a download that breaks midway too", async () => {
    const client = {
      pull: async () => ({}),
      modem: {
        followProgress: (_: unknown, done: (error: Error | null) => void) =>
          done(new Error("unexpected EOF")),
      },
    } as never;
    await expect(pullImage(client, "shop:1")).rejects.toThrow(
      "Could not download the image shop:1. unexpected EOF",
    );
  });
});

describe("streamContainerLogs", () => {
  const fakeClient = (
    logs: () => Promise<NodeJS.ReadableStream>,
    demux?: ReturnType<typeof vi.fn>,
  ) =>
    ({
      getContainer: () => ({ logs }),
      modem: {
        demuxStream:
          demux ??
          ((stream: NodeJS.ReadableStream, stdout: NodeJS.WritableStream) => {
            stream.on("data", (chunk: Buffer) => stdout.write(chunk));
          }),
      },
    }) as never;

  it("reports an error on the opened stream and invokes onEnd once", async () => {
    const stream = new PassThrough();
    const lines: string[] = [];
    const onEnd = vi.fn();

    streamContainerLogs(
      fakeClient(async () => stream),
      "c1",
      (line) => lines.push(line),
      {
        onEnd,
      },
    );

    await vi.waitFor(() => expect(stream.listenerCount("error")).toBeGreaterThan(0));
    stream.emit("error", new Error("SSH channel closed"));
    stream.emit("close");

    expect(lines).toEqual(["[enerthya] container log stream lost: SSH channel closed"]);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("invokes onEnd when the log stream finishes cleanly", async () => {
    const stream = new PassThrough();
    const lines: string[] = [];
    const onEnd = vi.fn();

    streamContainerLogs(
      fakeClient(async () => stream),
      "c1",
      (line) => lines.push(line),
      {
        onEnd,
      },
    );

    await vi.waitFor(() => expect(stream.listenerCount("end")).toBeGreaterThan(0));
    stream.end(Buffer.from("ready\n"));

    await vi.waitFor(() => expect(onEnd).toHaveBeenCalledTimes(1));
    expect(lines).toEqual(["ready"]);
  });

  it("reports opening failures and invokes onEnd", async () => {
    const lines: string[] = [];
    const onEnd = vi.fn();

    streamContainerLogs(
      fakeClient(async () => {
        throw new Error("No such container");
      }),
      "c1",
      (line) => lines.push(line),
      { onEnd },
    );

    await vi.waitFor(() => expect(onEnd).toHaveBeenCalledTimes(1));
    expect(lines).toEqual(["[enerthya] could not read the container log: No such container"]);
  });

  it("destroys a stream that resolves after stop is called", async () => {
    const stream = new PassThrough();
    const demux = vi.fn();
    const onEnd = vi.fn();
    let resolveLogs!: (value: NodeJS.ReadableStream) => void;

    const stop = streamContainerLogs(
      fakeClient(
        () =>
          new Promise<NodeJS.ReadableStream>((resolve) => {
            resolveLogs = resolve;
          }),
        demux,
      ),
      "c1",
      vi.fn(),
      { onEnd },
    );

    stop();
    resolveLogs(stream);

    await vi.waitFor(() => expect(stream.destroyed).toBe(true));
    expect(demux).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
