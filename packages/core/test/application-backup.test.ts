import { describe, expect, it } from "vitest";
import {
  describeApplicationBackup,
  folderMismatch,
  foldersMatch,
  formatBytes,
  manifestEntry,
  manifestHash,
  parseManifest,
} from "../src/application-backup";

const DIGEST_A = "a".repeat(64);
const DIGEST_B = "b".repeat(64);

describe("application backup manifests", () => {
  it("normalises sha256sum output and sorts paths", () => {
    const entries = parseManifest(`${DIGEST_B}  ./config.yml\n${DIGEST_A}  ./data.db\n`);
    expect(entries).toEqual([`${DIGEST_A}  data.db`, `${DIGEST_B}  config.yml`]);
  });

  it("refuses a listing that is not made of digests", () => {
    expect(() => parseManifest("tar: removing leading slash\n")).toThrow(/sha256 manifest/);
  });

  it("hashes the same files to the same digest regardless of order or prefix", () => {
    const one = manifestHash([manifestEntry(DIGEST_A, "./a"), manifestEntry(DIGEST_B, "./b")]);
    const two = manifestHash([manifestEntry(DIGEST_B, "b"), manifestEntry(DIGEST_A, "a")]);
    expect(one).toBe(two);
    expect(one).not.toBe(manifestHash([manifestEntry(DIGEST_A, "./a")]));
  });

  it("describes the captured folders in prose", () => {
    expect(
      describeApplicationBackup([
        { path: "/data", volume: "v1", files: 3, bytes: 4096, manifestHash: DIGEST_A },
        { path: "/config", volume: "v2", files: 0, bytes: 0, manifestHash: DIGEST_B },
      ]),
    ).toBe("3 files (4.0 KB) across 2 data folders");
    expect(describeApplicationBackup([])).toBe("0 files (0 B) across 0 data folders");
  });

  it("formats byte sizes at each unit", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1024 * 1024 * 3.5)).toBe("3.5 MB");
  });

  it("only lets a restore touch the exact folders the backup captured", () => {
    expect(foldersMatch(["/data", "/config"], ["/config", "/data"])).toBe(true);
    expect(foldersMatch(["/data"], ["/data", "/config"])).toBe(false);
    expect(foldersMatch(["/data"], ["/other"])).toBe(false);
    expect(foldersMatch(["/data"], null)).toBe(false);
  });

  it("names the first folder whose content changed", () => {
    const expected = [
      { path: "/data", manifestHash: DIGEST_A },
      { path: "/config", manifestHash: DIGEST_B },
    ];
    expect(folderMismatch(expected, { "/data": DIGEST_A, "/config": DIGEST_B })).toBeNull();
    expect(folderMismatch(expected, { "/data": DIGEST_B, "/config": DIGEST_B })).toMatch(/\/data/);
    expect(folderMismatch(expected, { "/data": DIGEST_A })).toMatch(/did not list.*\/config/);
  });
});
