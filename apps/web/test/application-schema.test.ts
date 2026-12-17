import { describe, expect, it } from "vitest";
import { applicationSchema, applicationSettingsSchema } from "@/lib/validation/application";

const base = {
  name: "Sentinel Tickets",
  environmentId: "env_1",
  sourceType: "image" as const,
  kind: "service" as const,
  dockerImage: "ghcr.io/ralphkb/sentinel-tickets:latest",
  gitBranch: "main",
  buildType: "dockerfile" as const,
  port: 3000,
  healthcheckPath: "/",
};

describe("applicationSchema — a background service", () => {
  it("accepts a service that mounts the files it reads", () => {
    const parsed = applicationSchema.safeParse({
      ...base,
      volumes: [
        { source: "/data/enerthya/apps/app_1/config.yml", target: "/app/config.yml" },
        { source: "/data/enerthya/apps/app_1/data", target: "/app/data" },
      ],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.volumes).toHaveLength(2);
  });

  it("defaults to a web application with no mounts", () => {
    const parsed = applicationSchema.safeParse({ ...base, kind: undefined, volumes: [] });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.kind).toBe("web");
      expect(parsed.data.volumes).toEqual([]);
    }
  });

  it("refuses a relative host path", () => {
    const parsed = applicationSchema.safeParse({
      ...base,
      volumes: [{ source: "config.yml", target: "/app/config.yml" }],
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses a path that climbs out of its directory", () => {
    const parsed = applicationSchema.safeParse({
      ...base,
      volumes: [{ source: "/data/enerthya/apps/app_1/../../etc/shadow", target: "/app/x" }],
    });
    expect(parsed.success).toBe(false);
  });

  for (const source of [
    "/data/enerthya",
    "/data/enerthya/.env",
    "/data/enerthya/backups/app.dump",
    "/.",
    "//etc",
    "//var/run/docker.sock",
    "/var/run/docker.sock",
  ]) {
    it(`refuses ${source}`, () => {
      const parsed = applicationSchema.safeParse({
        ...base,
        volumes: [{ source, target: "/app/x" }],
      });
      expect(parsed.success).toBe(false);
    });
  }
});

describe("applicationSchema — a Compose stack", () => {
  const stack = {
    name: "Tickets stack",
    environmentId: "env_1",
    sourceType: "git" as const,
    gitUrl: "https://github.com/example/tickets",
    gitBranch: "main",
    kind: "compose" as const,
    port: 3000,
    healthcheckPath: "/",
  };

  it("accepts a compose stack without a build type", () => {
    const parsed = applicationSchema.safeParse(stack);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.kind).toBe("compose");
      // The stack builds per service; the row records the stack's strategy.
      expect(parsed.data.buildType).toBe("docker-compose");
    }
  });

  it("replaces a build type sent for a compose stack", () => {
    const parsed = applicationSchema.safeParse({ ...stack, buildType: "dockerfile" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.buildType).toBe("docker-compose");
  });

  it("refuses a compose stack that is not a repository", () => {
    const parsed = applicationSchema.safeParse({
      ...stack,
      sourceType: "image",
      dockerImage: "ghcr.io/example/tickets:latest",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.map((issue) => issue.path[0])).toContain("sourceType");
    }
  });
});

describe("applicationSettingsSchema — log retention", () => {
  const settings = {
    name: "Shop",
    sourceType: "image" as const,
    gitUrl: "",
    dockerImage: "nginx:1.27-alpine",
    gitBranch: "main",
    buildType: "dockerfile" as const,
    port: 3000,
    healthcheckPath: "/",
    volumes: [],
    dataPaths: [],
    memoryMb: 512,
    cpus: 1,
  };

  it("accepts 0 (keep forever) and 90 days, and refuses 91", () => {
    const zero = applicationSettingsSchema.safeParse({ ...settings, logRetentionDays: 0 });
    expect(zero.success).toBe(true);
    const ninety = applicationSettingsSchema.safeParse({ ...settings, logRetentionDays: 90 });
    expect(ninety.success).toBe(true);
    const tooLong = applicationSettingsSchema.safeParse({ ...settings, logRetentionDays: 91 });
    expect(tooLong.success).toBe(false);
  });
});
