export type ScanSeverity = "critical" | "high" | "medium" | "low" | "unknown";

export type ScanFinding = {
  id: string;
  package: string;
  installedVersion: string;
  fixedVersion: string | null;
  severity: ScanSeverity;
  title: string | null;
  target: string;
};

export type ScanReport = {
  critical: number;
  high: number;
  medium: number;
  low: number;
  unknown: number;
  total: number;
  fixable: number;
  findings: ScanFinding[];
};

const SEVERITY_ORDER: Record<ScanSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  unknown: 4,
};

function normalizeSeverity(value: unknown): ScanSeverity {
  const text = typeof value === "string" ? value.toLowerCase() : "";
  if (text === "critical" || text === "high" || text === "medium" || text === "low") return text;
  return "unknown";
}

/**
 * Turns the JSON Trivy writes for `trivy image` into the counts and the first
 * fifty findings the panel shows. Duplicate vulnerability/package rows across
 * layers are collapsed, and the sort puts what needs fixing first.
 */
export function parseTrivyReport(json: string): ScanReport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("Trivy did not return JSON.");
  }
  const results = (parsed as { Results?: unknown } | null)?.Results;
  if (!Array.isArray(results)) throw new Error("Trivy output had no Results.");

  const unique = new Map<string, ScanFinding>();
  for (const result of results) {
    if (typeof result !== "object" || result === null) continue;
    const targetValue = (result as { Target?: unknown }).Target;
    const target = typeof targetValue === "string" ? targetValue : "";
    const vulnerabilities = (result as { Vulnerabilities?: unknown }).Vulnerabilities;
    if (!Array.isArray(vulnerabilities)) continue;
    for (const item of vulnerabilities) {
      if (typeof item !== "object" || item === null) continue;
      const raw = item as Record<string, unknown>;
      if (typeof raw.VulnerabilityID !== "string" || typeof raw.PkgName !== "string") continue;
      const installedVersion = typeof raw.InstalledVersion === "string" ? raw.InstalledVersion : "";
      const fixedVersion =
        typeof raw.FixedVersion === "string" && raw.FixedVersion.length > 0
          ? raw.FixedVersion
          : null;
      const finding: ScanFinding = {
        id: raw.VulnerabilityID,
        package: raw.PkgName,
        installedVersion,
        fixedVersion,
        severity: normalizeSeverity(raw.Severity),
        title: typeof raw.Title === "string" && raw.Title.length > 0 ? raw.Title : null,
        target,
      };
      const key = `${finding.id}|${finding.package}|${finding.installedVersion}|${finding.target}`;
      if (!unique.has(key)) unique.set(key, finding);
    }
  }

  const findings = [...unique.values()].sort((a, b) => {
    const severity = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (severity !== 0) return severity;
    return a.id.localeCompare(b.id) || a.package.localeCompare(b.package);
  });

  const report: ScanReport = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unknown: 0,
    total: findings.length,
    fixable: findings.filter((finding) => finding.fixedVersion !== null).length,
    findings: findings.slice(0, 50),
  };
  for (const finding of findings) report[finding.severity] += 1;
  return report;
}
