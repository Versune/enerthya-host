import { describe, expect, it } from "vitest";
import {
  bindMountRefusal,
  rollbackRefusal,
  TARGET_PROBE_MAX_AGE_MS,
  targetRefusal,
} from "../src/target";

const NOW = new Date("2026-12-12T12:00:00Z");

function server(overrides: Partial<Parameters<typeof targetRefusal>[0]> = {}) {
  return {
    id: "srv_1",
    name: "edge-1",
    isLocal: false,
    status: "ready" as const,
    lastProbeAt: new Date(NOW.getTime() - 60_000),
    ...overrides,
  };
}

describe("targetRefusal", () => {
  it("accepts a remote server with a recent successful probe", () => {
    expect(targetRefusal(server(), NOW)).toBeNull();
  });

  it("accepts the local row without a probe: the worker's own connect is the probe", () => {
    expect(
      targetRefusal(server({ isLocal: true, status: "pending", lastProbeAt: null }), NOW),
    ).toBeNull();
  });

  it("refuses a server that never passed a probe", () => {
    expect(targetRefusal(server({ status: "pending", lastProbeAt: null }), NOW)).toMatch(
      /has not passed a connection test/,
    );
    expect(targetRefusal(server({ status: "unreachable" }), NOW)).toMatch(
      /has not passed a connection test/,
    );
  });

  it("refuses a probe older than the window, and names how old it is", () => {
    const stale = new Date(NOW.getTime() - TARGET_PROBE_MAX_AGE_MS - 5 * 60_000);
    expect(targetRefusal(server({ lastProbeAt: stale }), NOW)).toMatch(
      /was last tested 20 minutes ago/,
    );
  });

  it("accepts a probe exactly at the edge of the window", () => {
    const edge = new Date(NOW.getTime() - TARGET_PROBE_MAX_AGE_MS);
    expect(targetRefusal(server({ lastProbeAt: edge }), NOW)).toBeNull();
  });
});

describe("rollbackRefusal", () => {
  it("accepts a rollback on the host that built the image", () => {
    expect(
      rollbackRefusal({
        image: "store:dep_1",
        rollbackHost: "srv_1",
        targetHost: "srv_1",
      }),
    ).toBeNull();
  });

  it("accepts an ordinary deploy, which has no preset image", () => {
    expect(rollbackRefusal({ image: null, rollbackHost: null, targetHost: "srv_1" })).toBeNull();
  });

  it("refuses a rollback onto a different host instead of pulling a tag that is not there", () => {
    expect(
      rollbackRefusal({
        image: "store:dep_1",
        rollbackHost: "srv_1",
        targetHost: "srv_2",
      }),
    ).toMatch(/was built on another server/);
  });

  it("refuses a local rollback from a deployment that ran remotely", () => {
    expect(
      rollbackRefusal({
        image: "store:dep_1",
        rollbackHost: "srv_1",
        targetHost: null,
      }),
    ).toMatch(/was built on another server/);
  });
});

describe("bindMountRefusal", () => {
  it("allows host mounts on the local host", () => {
    expect(
      bindMountRefusal([{ source: "/data/enerthya/apps/a/config", target: "/config" }], false),
    ).toBeNull();
  });

  it("refuses a host mount on a remote host and names the path", () => {
    expect(
      bindMountRefusal([{ source: "/data/x/config.yml", target: "/app/config.yml" }], true),
    ).toMatch(/cannot mount \/data\/x\/config\.yml/);
  });

  it("allows a remote application without mounts", () => {
    expect(bindMountRefusal(null, true)).toBeNull();
    expect(bindMountRefusal([], true)).toBeNull();
  });
});
