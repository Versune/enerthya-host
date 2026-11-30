import { beforeEach, describe, expect, it, vi } from "vitest";

const appCount = vi.fn();
const dbCount = vi.fn();
const insertApp = vi.fn();
const insertDb = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@enerthya/db")>();
  return {
    ...actual,
    getDb: () => ({}),
    environmentBelongsTo: async () => true,
    environmentInOrganization: async () => true,
    applicationSlugTaken: async () => false,
    countApplications: (...args: unknown[]) => appCount(...args),
    countDatabases: (...args: unknown[]) => dbCount(...args),
    insertApplication: (...args: unknown[]) => insertApp(...args),
    insertManagedDatabase: (...args: unknown[]) => insertDb(...args),
  };
});

const { createApplication } = await import("@/lib/applications");
const { createManagedDatabase } = await import("@/lib/databases");
const { QuotaExceededError } = await import("@/lib/quota");

const application = {
  name: "Quota app",
  environmentId: "env_1",
  sourceType: "image" as const,
  kind: "web" as const,
  volumes: [],
  dockerImage: "nginx:alpine",
  gitBranch: "main",
  buildType: "dockerfile" as const,
  port: 80,
  healthcheckPath: "/",
};

describe("per-organization quotas", () => {
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
    appCount.mockReset().mockResolvedValue(0);
    dbCount.mockReset().mockResolvedValue(0);
    insertApp.mockReset().mockResolvedValue("app_new");
    insertDb.mockReset().mockResolvedValue(undefined);
  });

  it("creates an application below the limit", async () => {
    await expect(createApplication("org_1", application)).resolves.toBe("app_new");
    expect(insertApp).toHaveBeenCalledTimes(1);
  });

  it("refuses the 26th application", async () => {
    appCount.mockResolvedValue(25);
    await expect(createApplication("org_1", application)).rejects.toBeInstanceOf(
      QuotaExceededError,
    );
    expect(insertApp).not.toHaveBeenCalled();
  });

  it("refuses the 6th managed database", async () => {
    dbCount.mockResolvedValue(5);
    await expect(
      createManagedDatabase("org_1", { name: "quota-db", environmentId: "env_1", version: "17" }),
    ).rejects.toBeInstanceOf(QuotaExceededError);
    expect(insertDb).not.toHaveBeenCalled();
  });
});
