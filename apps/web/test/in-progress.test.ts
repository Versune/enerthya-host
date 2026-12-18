import { backupStatus, deploymentStatus } from "@enerthya/db";
import { describe, expect, it } from "vitest";
import { backupInProgress, deploymentInProgress } from "@/lib/in-progress";

describe("work in progress", () => {
  it("waits on every deployment status the worker has yet to settle", () => {
    expect(deploymentStatus.enumValues.filter(deploymentInProgress)).toEqual([
      "queued",
      "building",
      "deploying",
      "healthcheck",
    ]);
  });

  it("waits on a backup until it succeeds or fails", () => {
    expect(backupStatus.enumValues.filter((status) => backupInProgress({ status }))).toEqual([
      "scheduled",
      "running",
    ]);
  });

  it("keeps waiting while a finished backup is being restored or its copy dropped", () => {
    const waits = (restoreState: string | null) =>
      backupInProgress({ status: "succeeded", restoreState });
    expect(["queued", "running", "dropping"].every(waits)).toBe(true);
    expect([null, "succeeded", "failed", "dropped"].some(waits)).toBe(false);
  });
});
