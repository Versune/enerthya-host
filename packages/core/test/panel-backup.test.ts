import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  encryptionKeyFingerprint,
  isPanelBackupDue,
  panelBackupFileName,
} from "../src/panel-backup";

const at = (iso: string) => new Date(iso);

describe("isPanelBackupDue", () => {
  const now = at("2026-12-13T12:00:00Z");
  it("copies every day, and retries a failure after an hour", () => {
    expect(isPanelBackupDue(null, now)).toBe(true);
    const due = (status: "succeeded" | "failed" | "running", iso: string) =>
      isPanelBackupDue({ status, createdAt: at(iso) }, now);
    expect(due("succeeded", "2026-12-12T12:00:01Z")).toBe(false);
    expect(due("succeeded", "2026-12-12T12:00:00Z")).toBe(true);
    expect(due("failed", "2026-12-13T11:30:00Z")).toBe(false);
    expect(due("failed", "2026-12-13T11:00:00Z")).toBe(true);
    expect(due("running", "2026-12-01T00:00:00Z")).toBe(false);
  });
});

describe("encryptionKeyFingerprint", () => {
  it("is the value install.sh computes before it accepts a restore", () => {
    const key = "q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjRWeJA=";
    const shell = execFileSync(
      "sh",
      ["-c", "printf 'enerthya-key:%s' \"$KEY\" | sha256sum | cut -c1-8"],
      { encoding: "utf8", env: { ...process.env, KEY: key } },
    ).trim();
    expect(encryptionKeyFingerprint(key)).toBe(shell);
    expect(panelBackupFileName(at("2026-12-13T06:30:59Z"), shell)).toBe(
      `enerthya-panel-20261213-0630-key-${shell}.dump`,
    );
  });
});
