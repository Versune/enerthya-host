import { describe, expect, it } from "vitest";
import { DISK_FREE_COMMAND, diskRefusal, MIN_FREE_DISK_BYTES, parseDiskFree } from "../src/disk";

const GiB = 1024 ** 3;

describe("parseDiskFree", () => {
  it("reads the available column of df -P -k", () => {
    const output = [
      "Filesystem     1024-blocks     Used Available Capacity Mounted on",
      "/dev/sda1         41152736 30000000  10000000      75% /",
    ].join("\n");
    expect(parseDiskFree(output)).toBe(10_000_000 * 1024);
  });

  it("reads a line that wrapped after a long device name", () => {
    const output = [
      "Filesystem     1024-blocks     Used Available Capacity Mounted on",
      "/dev/mapper/a-very-long-volume-group-name-root",
      "                  41152736 40000000    500000      99% /var/lib/docker",
    ].join("\n");
    expect(parseDiskFree(output)).toBe(500_000 * 1024);
  });

  it("answers null for output it cannot read", () => {
    expect(parseDiskFree("")).toBeNull();
    expect(parseDiskFree("df: cannot read table of mounted file systems")).toBeNull();
  });
});

describe("diskRefusal", () => {
  it("refuses a host below the minimum and names it", () => {
    const message = diskRefusal(GiB / 2, "edge-1");
    expect(message).toContain("edge-1 has 0.5 GB free");
    expect(message).toContain("at least 2.0 GB");
  });

  it("lets a host with enough space, or an unknown amount, through", () => {
    expect(diskRefusal(MIN_FREE_DISK_BYTES, "edge-1")).toBeNull();
    expect(diskRefusal(null, "edge-1")).toBeNull();
  });

  it("asks Docker where it keeps its data, with / as the fallback", () => {
    expect(DISK_FREE_COMMAND).toContain("DockerRootDir");
    expect(DISK_FREE_COMMAND).toContain('"$' + '{root:-/}"');
  });
});
