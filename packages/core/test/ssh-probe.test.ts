import { Server, type ServerChannel } from "ssh2";
import { describe, expect, it } from "vitest";
import { generateDeployKey } from "../src/deploy-key";
import { hostKeyFingerprint, probeServer } from "../src/ssh";

/**
 * A real SSH handshake on loopback, with a real host key. The refusal path is
 * the one that matters: a host whose key does not match the pin must be
 * refused, not trusted on first use a second time.
 */

type Fixture = {
  port: number;
  fingerprint: string;
  /** The last command the client asked the server to run. */
  commands: string[];
  close: () => Promise<void>;
};

function startServer(output: string, { forwarding = true } = {}): Promise<Fixture> {
  const hostKeys = generateDeployKey();
  const commands: string[] = [];

  const server = new Server({ hostKeys: [hostKeys.privateKey] }, (client) => {
    client
      // The refusal test aborts the handshake on purpose; the server sees a
      // KEY_EXCHANGE_FAILED disconnect and must not take the runner down.
      .on("error", () => undefined)
      .on("authentication", (context) => {
        if (context.method === "publickey") context.accept();
        else context.reject();
      })
      .on("ready", () => {
        // Without a listener ssh2 refuses the channel as prohibited, which is
        // what OpenSSH answers with `AllowTcpForwarding no`.
        if (forwarding) client.on("tcpip", (accept) => accept().end());
        client.on("session", (accept) => {
          const session = accept();
          session.on("exec", (acceptExec, _reject, info) => {
            commands.push(info.command);
            const stream = acceptExec() as ServerChannel;
            stream.write(output);
            stream.exit(0);
            stream.end();
          });
        });
      });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("no port");
      resolve({
        port: address.port,
        fingerprint: hostKeyFingerprint(
          Buffer.from(hostKeys.publicKey.split(" ")[1] ?? "", "base64"),
        ),
        commands,
        close: () =>
          new Promise<void>((done) => {
            // probeServer ends its client before resolving, so the only
            // connection left is one already closing.
            server.close(() => done());
          }),
      });
    });
  });
}

const target = (port: number, expectedHostKey?: string) => ({
  host: "127.0.0.1",
  port,
  username: "deploy",
  privateKey: generateDeployKey().privateKey,
  expectedHostKey,
});

describe("probeServer", () => {
  it("refuses a host whose key does not match the pin", async () => {
    const fixture = await startServer("socket /var/run/docker.sock\ndaemon docker 0 27.3.1\n");
    try {
      const result = await probeServer(
        target(fixture.port, hostKeyFingerprint(Buffer.from("some-other-host"))),
        4_000,
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("Host key changed");
      expect(result.error).toContain(fixture.fingerprint);
      // The handshake never completed, so no command ran on the host.
      expect(fixture.commands).toHaveLength(0);
    } finally {
      await fixture.close();
    }
  });

  it("accepts the pinned key and reports the daemon and its socket", async () => {
    const output =
      "socket /var/run/docker.sock\ndaemon docker 0 27.3.1\n" + "socket /run/podman/podman.sock\n";
    const fixture = await startServer(output);
    try {
      const result = await probeServer(target(fixture.port, fixture.fingerprint), 4_000);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result).toMatchObject({
        runtime: "docker",
        version: "27.3.1",
        daemon: true,
        socketPath: "/var/run/docker.sock",
        error: null,
        forwardingError: null,
        fingerprint: fixture.fingerprint,
      });
      // The probe asks the daemon for its version; `docker --version` alone
      // would pass on a host where no daemon is running.
      expect(fixture.commands).toHaveLength(1);
      expect(fixture.commands[0]).toContain("docker info --format");
      expect(fixture.commands[0]).toContain("-S");
    } finally {
      await fixture.close();
    }
  });

  it("says when SSH would keep the panel away from the applications", async () => {
    const fixture = await startServer("socket /var/run/docker.sock\ndaemon docker 0 27.3.1\n", {
      forwarding: false,
    });
    try {
      const result = await probeServer(target(fixture.port, fixture.fingerprint), 4_000);
      expect(result).toMatchObject({ ok: true, daemon: true, error: null });
      if (result.ok) expect(result.forwardingError).toMatch(/AllowTcpForwarding yes/);
    } finally {
      await fixture.close();
    }
  });

  it("pins an unpinned host on first use and reports why the daemon is missing", async () => {
    const fixture = await startServer("daemon docker 1 connection refused\n");
    try {
      const result = await probeServer(target(fixture.port), 4_000);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.daemon).toBe(false);
      expect(result.runtime).toBe("docker");
      expect(result.version).toBeNull();
      expect(result.error).toContain("connection refused");
      expect(result.fingerprint).toBe(fixture.fingerprint);
    } finally {
      await fixture.close();
    }
  });
});
