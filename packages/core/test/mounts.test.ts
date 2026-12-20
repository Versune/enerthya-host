import { describe, expect, it } from "vitest";
import { isPermittedMountSource, normalizeMountSource } from "../src/mounts";

describe("isPermittedMountSource", () => {
  it("accepts an application's own state directory", () => {
    expect(isPermittedMountSource("/data/enerthya/apps/app_1/config.yml", "app_1")).toBe(true);
    expect(isPermittedMountSource("/data/enerthya/apps/app_1/data", "app_1")).toBe(true);
    expect(isPermittedMountSource("/data/enerthya/apps/app_1/config.yml")).toBe(true);
  });

  it("rejects the install state root and the files beside the app directories", () => {
    expect(isPermittedMountSource("/data/enerthya")).toBe(false);
    expect(isPermittedMountSource("/data/enerthya/.env")).toBe(false);
    expect(isPermittedMountSource("/data/enerthya/backups/app.dump")).toBe(false);
    expect(isPermittedMountSource("/data/enerthya/source/v1")).toBe(false);
  });

  it("rejects another application's directory when the id is known", () => {
    expect(isPermittedMountSource("/data/enerthya/apps/app_2/config.yml", "app_1")).toBe(false);
  });

  it("rejects aliases that path normalisation would change", () => {
    for (const source of [
      "/.",
      "/./",
      "//etc",
      "/./etc",
      "/.//etc",
      "//var/run/docker.sock",
      "/var//run/docker.sock",
      "/data/enerthya/apps/app_1/../app_2/x",
    ]) {
      expect(isPermittedMountSource(source)).toBe(false);
    }
  });

  it("rejects the forbidden host roots", () => {
    for (const source of [
      "/",
      "/etc",
      "/proc",
      "/sys",
      "/dev",
      "/root",
      "/home/rdp",
      "/var/run/docker.sock",
      "/var/lib/docker",
    ]) {
      expect(isPermittedMountSource(source)).toBe(false);
    }
  });

  it("rejects host paths outside the application directory by default", () => {
    for (const source of ["/tmp/app-data", "/opt/app/config.yml", "/mnt/shared"]) {
      expect(isPermittedMountSource(source, "app_1")).toBe(false);
    }
  });

  it("rejects the application directory itself and another app's subtree", () => {
    expect(isPermittedMountSource("/data/enerthya/apps/app_1", "app_1")).toBe(false);
    expect(isPermittedMountSource("/data/enerthya/apps/app_2/config.yml", "app_1")).toBe(false);
  });
});

describe("normalizeMountSource", () => {
  it("returns the source only when it is already canonical", () => {
    expect(normalizeMountSource("/tmp/ok")).toBe("/tmp/ok");
    expect(normalizeMountSource("relative")).toBeNull();
    expect(normalizeMountSource("/tmp/../etc")).toBeNull();
    expect(normalizeMountSource("/tmp/")).toBeNull();
  });
});
