import { describe, expect, it } from "vitest";
import { applicationSchema, applicationSettingsSchema } from "@/lib/validation/application";

const image = {
  name: "Shop",
  environmentId: "env_1",
  sourceType: "image" as const,
  dockerImage: "ghcr.io/team/shop:1",
  port: 3000,
  healthcheckPath: "/",
  volumes: [],
  dataPaths: [],
  memoryMb: 512,
  cpus: 1,
  gitUrl: "",
  gitBranch: "main",
  buildType: "dockerfile" as const,
};

describe("registry credential validation", () => {
  it("accepts an image with username, token and host", () => {
    const parsed = applicationSchema.safeParse({
      ...image,
      registryHost: "ghcr.io",
      registryUsername: "bot",
      registryToken: "secret",
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses a username without a token and a token without a username", () => {
    expect(applicationSchema.safeParse({ ...image, registryUsername: "bot" }).success).toBe(false);
    expect(applicationSchema.safeParse({ ...image, registryToken: "secret" }).success).toBe(false);
  });

  it("refuses a registry host that carries a scheme or path", () => {
    expect(
      applicationSchema.safeParse({ ...image, registryHost: "https://ghcr.io/team" }).success,
    ).toBe(false);
    expect(
      applicationSchema.safeParse({
        ...image,
        registryHost: "ghcr.io",
        registryUsername: "bot",
        registryToken: "secret",
      }).success,
    ).toBe(true);
  });

  it("allows an update that omits the registry fields to keep what is stored", () => {
    expect(applicationSettingsSchema.safeParse(image).success).toBe(true);
  });
});
