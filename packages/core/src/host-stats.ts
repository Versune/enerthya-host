export type HostStats = {
  cpuPercent: number;
  /** 1-minute load average, as the OS reports it. */
  loadAverage: number;
  memoryUsed: number;
  memoryTotal: number;
  diskUsed: number;
  diskTotal: number;
  diskPercent: number;
  uptimeSeconds: number;
  cores: number;
  platform: string;
};

/** What the worker collects from systeminformation; only what is charted. */
export type HostStatsInput = {
  load: { currentLoad: number | null; avgLoad: number | null };
  memory: { total: number; used: number };
  disk: { size: number; used: number };
  uptimeSeconds: number;
  cores: number;
  platform: string;
};

function percent(used: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.round((used / total) * 1000) / 10;
}

/**
 * Normalises the collector's numbers into one sample. Kept pure so a machine
 * with no disks, a zero memory total (some containers) or a null load can be
 * tested without systeminformation.
 */
export function readHostStats(input: HostStatsInput): HostStats {
  return {
    cpuPercent: Math.round((input.load.currentLoad ?? 0) * 10) / 10,
    loadAverage: input.load.avgLoad ?? 0,
    memoryUsed: input.memory.used,
    memoryTotal: input.memory.total,
    diskUsed: input.disk.used,
    diskTotal: input.disk.size,
    diskPercent: percent(input.disk.used, input.disk.size),
    uptimeSeconds: input.uptimeSeconds,
    cores: input.cores,
    platform: input.platform,
  };
}

/**
 * Fixed commands run over SSH on a remote Linux server; `systeminformation`
 * cannot read another machine. Nothing in it comes from a user.
 */
export const REMOTE_HOST_STATS_COMMAND = [
  "head -n1 /proc/stat",
  "sleep 1",
  "head -n1 /proc/stat",
  "echo ---",
  "cat /proc/loadavg",
  "echo ---",
  "cat /proc/meminfo",
  "echo ---",
  "df -P -k /",
  "echo ---",
  "nproc",
  "echo ---",
  "cat /proc/uptime",
  "echo ---",
  "uname -sr",
].join("; ");

/** user..steal of a `/proc/stat` cpu line, as [busy-or-idle total, idle]. */
function cpuTimes(line: string | undefined): { total: number; idle: number } {
  const fields = (line ?? "").trim().split(/\s+/).slice(1, 9).map(Number);
  if (fields.length < 4 || fields.some((value) => !Number.isFinite(value))) {
    throw new Error("The server's /proc/stat is not in the expected form.");
  }
  return {
    total: fields.reduce((sum, value) => sum + value, 0),
    idle: (fields[3] ?? 0) + (fields[4] ?? 0),
  };
}

function meminfo(text: string, key: string): number {
  const match = new RegExp(`^${key}:\\s+(\\d+) kB`, "m").exec(text);
  return match ? Number(match[1]) * 1024 : 0;
}

/** Turns the output of `REMOTE_HOST_STATS_COMMAND` into the same sample as this machine's. */
export function parseRemoteHostStats(output: string): HostStats {
  const sections = output.split(/^---$/m).map((section) => section.trim());
  if (sections.length < 7) throw new Error("The server did not answer every host reading.");
  const [stat = "", loadavg = "", memory = "", df = "", nproc = "", uptime = "", uname = ""] =
    sections;

  const [first, second] = stat.split("\n");
  const before = cpuTimes(first);
  const after = cpuTimes(second);
  const elapsed = after.total - before.total;
  const currentLoad = elapsed > 0 ? (1 - (after.idle - before.idle) / elapsed) * 100 : 0;

  const total = meminfo(memory, "MemTotal");
  const available = meminfo(memory, "MemAvailable") || meminfo(memory, "MemFree");
  // `df -P` prints a header, then: filesystem, 1024-blocks, used, available, capacity, mount.
  const root = (df.split("\n")[1] ?? "").trim().split(/\s+/);

  return readHostStats({
    load: { currentLoad, avgLoad: Number(loadavg.split(/\s+/)[0]) || 0 },
    memory: { total, used: Math.max(0, total - available) },
    disk: { size: Number(root[1] ?? 0) * 1024, used: Number(root[2] ?? 0) * 1024 },
    uptimeSeconds: Math.floor(Number(uptime.split(/\s+/)[0]) || 0),
    cores: Number(nproc) || 0,
    platform: uname,
  });
}
