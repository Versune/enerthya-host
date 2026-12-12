import { describe, expect, it } from "vitest";
import { checkHostKey, hostKeyFingerprint, parseProbeOutput } from "../src/ssh";

describe("host key", () => {
  const key = Buffer.from("host-key-a");
  const other = Buffer.from("host-key-b");

  it("formats an OpenSSH-style SHA256 fingerprint", () => {
    expect(hostKeyFingerprint(key)).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
  });

  it("trusts an unpinned key on first connect and reports it", () => {
    expect(checkHostKey(key)).toEqual({ ok: true, fingerprint: hostKeyFingerprint(key) });
  });

  it("accepts the pinned key", () => {
    expect(checkHostKey(key, hostKeyFingerprint(key)).ok).toBe(true);
  });

  it("refuses a different key instead of re-pinning it", () => {
    const result = checkHostKey(other, hostKeyFingerprint(key));
    expect(result.ok).toBe(false);
    expect(result.fingerprint).toBe(hostKeyFingerprint(other));
  });
});

describe("probe output", () => {
  it("reports a Docker daemon that answered, with its socket", () => {
    expect(parseProbeOutput("socket /var/run/docker.sock\ndaemon docker 0 29.10.1\n")).toEqual({
      runtime: "docker",
      version: "29.10.1",
      daemon: true,
      socketPath: "/var/run/docker.sock",
      error: null,
    });
  });

  it("distinguishes an installed client from a daemon that never answered", () => {
    const summary = parseProbeOutput(
      [
        "socket /var/run/docker.sock",
        "daemon docker 1 failed to connect to the docker API at unix:///var/run/docker.sock; check if the daemon is running: dial unix /var/run/docker.sock: connect: connection refused",
      ].join("\n"),
    );

    expect(summary).toMatchObject({
      runtime: "docker",
      version: null,
      daemon: false,
      socketPath: "/var/run/docker.sock",
    });
    expect(summary.error).toContain("failed to connect to the docker API");
  });

  it("reads Podman's JSON info and the system socket", () => {
    expect(
      parseProbeOutput(
        'socket /run/podman/podman.sock\ndaemon podman 0 {"host":{"x":1},"version":{"APIVersion":"5.2","Version":"5.8.6"}}\n',
      ),
    ).toEqual({
      runtime: "podman",
      version: "5.8.6",
      daemon: true,
      socketPath: "/run/podman/podman.sock",
      error: null,
    });
  });

  it("reads Podman's version from a payload truncated by the length cap", () => {
    const summary = parseProbeOutput(
      'daemon podman 0 {"host":{"huge":"aaaaaaaaaaaaaaaaaaaaaaaaaaaa", "version":{"APIVersion":"5.2","Version":"5.8.6"',
    );
    expect(summary).toMatchObject({ runtime: "podman", version: "5.8.6", daemon: true });
  });

  it("prefers Docker when both daemons answer, and keeps each runtime's socket", () => {
    const summary = parseProbeOutput(
      [
        "socket /var/run/docker.sock",
        "socket /run/podman/podman.sock",
        'daemon podman 0 {"version":{"Version":"5.8.6"}}',
        "daemon docker 0 29.10.1",
      ].join("\n"),
    );
    expect(summary).toMatchObject({
      runtime: "docker",
      version: "29.10.1",
      daemon: true,
      socketPath: "/var/run/docker.sock",
    });
  });

  it("records a Podman socket that exists even when the daemon is down", () => {
    const summary = parseProbeOutput(
      "socket /run/podman/podman.sock\ndaemon podman 1 Cannot connect to the Podman service",
    );
    expect(summary).toMatchObject({
      runtime: "podman",
      daemon: false,
      socketPath: "/run/podman/podman.sock",
    });
  });

  it("says no client is installed when there is nothing to run", () => {
    expect(parseProbeOutput("")).toEqual({
      runtime: null,
      version: null,
      daemon: false,
      socketPath: null,
      error: "No Docker or Podman client is installed on this host.",
    });
  });

  it("does not report a daemon that answered without a version", () => {
    const summary = parseProbeOutput("daemon docker 0 \n");
    expect(summary.daemon).toBe(false);
    expect(summary.error).toContain("without a readable version");
  });

  it("ignores a login banner and an unknown motd", () => {
    const summary = parseProbeOutput(
      [
        "Welcome to Ubuntu 24.04 LTS",
        "Last login: Mon Dec 1 10:00:00 2026 from 10.0.0.2",
        "socket /var/run/docker.sock",
        "daemon docker 0 27.3.1",
      ].join("\n"),
    );
    expect(summary).toMatchObject({ version: "27.3.1", daemon: true });
  });
});
