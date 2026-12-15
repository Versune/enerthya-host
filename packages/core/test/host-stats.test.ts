import { describe, expect, it } from "vitest";
import { parseRemoteHostStats, readHostStats } from "../src/host-stats";

const base = {
  load: { currentLoad: 12.34, avgLoad: 1.5 },
  memory: { total: 16 * 1024 ** 3, used: 4 * 1024 ** 3 },
  disk: { size: 100 * 1024 ** 3, used: 25 * 1024 ** 3 },
  uptimeSeconds: 86_400,
  cores: 8,
  platform: "linux",
};

describe("readHostStats", () => {
  it("rounds the CPU to one decimal and keeps the rest", () => {
    const sample = readHostStats(base);
    expect(sample.cpuPercent).toBe(12.3);
    expect(sample.loadAverage).toBe(1.5);
    expect(sample.cores).toBe(8);
    expect(sample.platform).toBe("linux");
  });

  it("computes the disk percentage", () => {
    expect(readHostStats(base).diskPercent).toBe(25);
  });

  it("reports zero for a null load rather than NaN", () => {
    const sample = readHostStats({ ...base, load: { currentLoad: null, avgLoad: null } });
    expect(sample.cpuPercent).toBe(0);
    expect(sample.loadAverage).toBe(0);
  });

  it("does not divide by a zero-sized disk", () => {
    expect(readHostStats({ ...base, disk: { size: 0, used: 0 } }).diskPercent).toBe(0);
  });
});

describe("parseRemoteHostStats", () => {
  const output = [
    "cpu  100 0 100 700 100 0 0 0 0 0",
    "cpu  150 0 150 750 150 0 0 0 0 0",
    "---",
    "0.42 0.30 0.20 1/123 4567",
    "---",
    "MemTotal:        8000000 kB\nMemFree:          500000 kB\nMemAvailable:    6000000 kB",
    "---",
    "Filesystem     1024-blocks    Used Available Capacity Mounted on\n/dev/sda1         1000000  250000    750000      25% /",
    "---",
    "4",
    "---",
    "3600.55 7000.00",
    "---",
    "Linux 6.1.0-57-amd64",
  ].join("\n");

  it("reads /proc, df, nproc and uname into one sample", () => {
    const sample = parseRemoteHostStats(output);
    // 200 ticks elapsed, 100 of them idle or waiting.
    expect(sample.cpuPercent).toBe(50);
    expect(sample.loadAverage).toBe(0.42);
    expect(sample.memoryTotal).toBe(8_000_000 * 1024);
    expect(sample.memoryUsed).toBe(2_000_000 * 1024);
    expect(sample.diskTotal).toBe(1_000_000 * 1024);
    expect(sample.diskPercent).toBe(25);
    expect(sample.cores).toBe(4);
    expect(sample.uptimeSeconds).toBe(3600);
    expect(sample.platform).toBe("Linux 6.1.0-57-amd64");
  });

  it("refuses output that is missing a section", () => {
    expect(() => parseRemoteHostStats("cpu 1 2 3 4\n---\n0.1")).toThrow(/every host reading/);
  });
});
