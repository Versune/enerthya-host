/**
 * How much of its server a container may use. There is always a limit: one
 * application without one can take the whole machine down with it. Free of node
 * imports, so the panel's form applies the same rule.
 */
export const DEFAULT_MEMORY_MB = 512;
export const MIN_MEMORY_MB = 64;
/** Above any real server; the worker compares with the one it deploys to. */
export const MAX_MEMORY_MB = 1024 * 1024;

export const DEFAULT_CPUS = 1;
export const MIN_CPUS = 0.1;
export const MAX_CPUS = 256;

export type ResourceLimits = {
  memoryMb: number;
  /** Thousandths of a processor, so that half of one is a whole number. */
  cpuMillis: number;
};

export function nanoCpus(limits: Pick<ResourceLimits, "cpuMillis">): number {
  return limits.cpuMillis * 1_000_000;
}

/** "512 MB · 0.5 CPU", "2 GB · 1.5 CPUs" */
export function describeLimits({ memoryMb, cpuMillis }: ResourceLimits): string {
  const memory = memoryMb % 1024 === 0 ? `${memoryMb / 1024} GB` : `${memoryMb} MB`;
  const cpus = cpuMillis / 1000;
  return `${memory} · ${cpus} ${cpus <= 1 ? "CPU" : "CPUs"}`;
}

/**
 * Why this server cannot give a container that much, or null when it can.
 * Checked before anything is built or stopped: Docker itself refuses too many
 * processors only when the container is created, and never too much memory.
 */
export function limitsRefusal(
  limits: ResourceLimits,
  server: { memoryBytes: number; cpus: number },
): string | null {
  if (server.cpus > 0 && limits.cpuMillis > server.cpus * 1000) {
    return `The application asks for ${limits.cpuMillis / 1000} CPUs and the server has ${server.cpus}. Lower it in Settings.`;
  }
  const serverMb = Math.floor(server.memoryBytes / 1024 / 1024);
  if (serverMb > 0 && limits.memoryMb > serverMb) {
    return `The application asks for ${limits.memoryMb} MB of memory and the server has ${serverMb} MB. Lower it in Settings.`;
  }
  return null;
}
