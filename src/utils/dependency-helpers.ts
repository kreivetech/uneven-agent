import { DepVulnerability, VulnSeverity } from '../interfaces/dependency-audit.js'

/**
 * Normalizes severity strings to standard VulnSeverity levels.
 */
export function normalizeSeverity(s: string): VulnSeverity {
  const lower = String(s).toLowerCase()
  if (lower === 'critical') return 'critical'
  if (lower === 'high')     return 'high'
  if (lower === 'moderate') return 'moderate'
  if (lower === 'low')      return 'low'
  return 'info'
}

/**
 * Parses the JSON output of `npm audit --json` (v2 report format).
 */
export function parseNpmAudit(json: string): DepVulnerability[] {
  try {
    const data = JSON.parse(json)
    const vulns = data?.vulnerabilities
    if (!vulns || typeof vulns !== 'object') return []

    return Object.values(vulns).map((v: any) => ({
      name:         String(v.name ?? 'unknown'),
      severity:     normalizeSeverity(v.severity),
      isDirect:     Boolean(v.isDirect),
      range:        String(v.range ?? '*'),
      fixAvailable: v.fixAvailable ?? false,
      via:          Array.isArray(v.via) ? v.via : [],
    }))
  } catch {
    return []
  }
}

/**
 * Counts vulnerabilities grouped by severity level.
 */
export function countVulnsBySeverity(vulns: DepVulnerability[]): Record<VulnSeverity, number> {
  const counts: Record<VulnSeverity, number> = {
    critical: 0, high: 0, moderate: 0, low: 0, info: 0,
  }
  for (const v of vulns) {
    counts[v.severity]++
  }
  return counts
}

/**
 * Extracts a human-readable title for a vulnerability from its source.
 */
export function getVulnTitle(vuln: DepVulnerability): string {
  for (const v of vuln.via) {
    if (typeof v === 'object' && v !== null && typeof v.title === 'string' && v.title) {
      return v.title
    }
  }
  return `Vulnerability in ${vuln.name}`
}
