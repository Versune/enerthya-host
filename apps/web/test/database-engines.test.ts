import { describe, expect, it } from "vitest";
import { managedDatabaseSchema } from "@/lib/validation/database";

describe("managedDatabaseSchema engines", () => {
  const base = { name: "shop-db", environmentId: "env_1" };

  it("defaults to Postgres 17 when the engine is absent", () => {
    const parsed = managedDatabaseSchema.safeParse({ ...base, version: "17" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.engine).toBe("postgres");
  });

  it("accepts MongoDB 8.0 and Redis 7.4", () => {
    expect(
      managedDatabaseSchema.safeParse({ ...base, engine: "mongodb", version: "8.0" }).success,
    ).toBe(true);
    expect(
      managedDatabaseSchema.safeParse({ ...base, engine: "redis", version: "7.4" }).success,
    ).toBe(true);
  });

  it("accepts MySQL 8.4 and MariaDB 11", () => {
    expect(
      managedDatabaseSchema.safeParse({ ...base, engine: "mysql", version: "8.4" }).success,
    ).toBe(true);
    expect(
      managedDatabaseSchema.safeParse({ ...base, engine: "mariadb", version: "11" }).success,
    ).toBe(true);
  });

  it("refuses a version from another engine", () => {
    const parsed = managedDatabaseSchema.safeParse({ ...base, engine: "mysql", version: "17" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toMatch(/MySQL versions/);
    }
  });
});
