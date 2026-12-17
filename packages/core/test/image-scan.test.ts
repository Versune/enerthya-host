import { describe, expect, it } from "vitest";
import { parseTrivyReport } from "../src/image-scan";

const REPORT = JSON.stringify({
  SchemaVersion: 2,
  Results: [
    {
      Target: "app (alpine 3.20)",
      Vulnerabilities: [
        {
          VulnerabilityID: "CVE-2024-0001",
          PkgName: "openssl",
          InstalledVersion: "3.1.0",
          FixedVersion: "3.1.1",
          Severity: "HIGH",
          Title: "Bad thing",
        },
        {
          VulnerabilityID: "CVE-2024-0002",
          PkgName: "zlib",
          InstalledVersion: "1.3",
          FixedVersion: "",
          Severity: "LOW",
          Title: "Minor thing",
        },
      ],
    },
    {
      Target: "app (alpine 3.20)",
      Vulnerabilities: [
        {
          VulnerabilityID: "CVE-2024-0001",
          PkgName: "openssl",
          InstalledVersion: "3.1.0",
          FixedVersion: "3.1.1",
          Severity: "HIGH",
          Title: "Duplicate across layers",
        },
        {
          VulnerabilityID: "CVE-2024-0003",
          PkgName: "libc",
          InstalledVersion: "0.9",
          FixedVersion: "1.0",
          Severity: "CRITICAL",
          Title: "Worse thing",
        },
      ],
    },
  ],
});

describe("parseTrivyReport", () => {
  it("counts severities, dedupes layers, and sorts critical first", () => {
    const report = parseTrivyReport(REPORT);
    expect(report).toMatchObject({
      critical: 1,
      high: 1,
      medium: 0,
      low: 1,
      unknown: 0,
      total: 3,
      fixable: 2,
    });
    expect(report.findings.map((finding) => finding.id)).toEqual([
      "CVE-2024-0003",
      "CVE-2024-0001",
      "CVE-2024-0002",
    ]);
    expect(report.findings[0]?.fixedVersion).toBe("1.0");
    expect(report.findings[2]?.fixedVersion).toBeNull();
  });

  it("refuses output that is not JSON or has no Results", () => {
    expect(() => parseTrivyReport("not json")).toThrow(/did not return JSON/);
    expect(() => parseTrivyReport("{}")).toThrow(/no Results/);
    expect(parseTrivyReport(JSON.stringify({ Results: [] }))).toMatchObject({ total: 0 });
  });
});
