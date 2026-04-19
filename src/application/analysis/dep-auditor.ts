/**
 * Dep Auditor — basic CVE check for npm dependencies (free tier)
 *
 * Runs `npm audit --json` and exposes pure parsing functions so the
 * output can be displayed in the `scan` command without a Pro license.
 * Full security reporting (CVSS scores, remediation plans) lives in `pentest`.
 */

import { execFile } from 'child_process'
import * as fs from 'fs/promises'
import * as path from 'path'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

export type VulnSeverity = 'critical' | 'high' | 'moderate' | 'low' | 'info'

export interface DepVulnerability {
  name: string
  severity: VulnSeverity
  isDirect: boolean
  range: string
  fixAvailable: boolean | { name: string; version: string; isSemVerMajor: boolean }
  via: any[]
}

export interface DepAuditResult {
  vulnerabilities: DepVulnerability[]
  skipped: boolean
  error?: string
}

// ─── Pure helpers (testable without I/O) ─────────────────────────────────────

function normalizeSeverity(s: string): VulnSeverity {
  if (s === 'critical') return 'critical'
  if (s === 'high')     return 'high'
  if (s === 'moderate') return 'moderate'
  if (s === 'low')      return 'low'
  return 'info'
}

/**
 * Parses the JSON output of `npm audit --json` (v2 report format) and returns
 * a flat list of vulnerabilities. Returns [] on invalid JSON or missing data.
 */
export function parseNpmAudit(json: string): DepVulnerability[] {
  try {
    const data = JSON.parse(json)
    const vulns = data?.vulnerabilities
    if (!vulns || typeof vulns !== 'object') return []
    return Object.values(vulns).map((v: any) => ({
      name:         String(v.name ?? 'unknown'),
      severity:     normalizeSeverity(String(v.severity ?? 'info')),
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
 * Counts vulnerabilities by severity level.
 */
export function countVulnsBySeverity(
  vulns: DepVulnerability[]
): Record<VulnSeverity, number> {
  const counts: Record<VulnSeverity, number> = {
    critical: 0, high: 0, moderate: 0, low: 0, info: 0,
  }
  for (const v of vulns) counts[v.severity]++
  return counts
}

/**
 * Extracts a human-readable title from the `via` array.
 * npm audit v2 via entries can be strings (pkg names) or objects with a title.
 */
export function getVulnTitle(vuln: DepVulnerability): string {
  for (const v of vuln.via) {
    if (typeof v === 'object' && v !== null && typeof v.title === 'string' && v.title) {
      return v.title
    }
  }
  return `Vulnerability in ${vuln.name}`
}

// ─── Auditor class ────────────────────────────────────────────────────────────

export class DepAuditor {
  constructor(private cwd: string = process.cwd()) {}

  async audit(): Promise<DepAuditResult> {
    // Skip silently if this is not an npm project
    try {
      await fs.access(path.join(this.cwd, 'package.json'))
    } catch {
      return { vulnerabilities: [], skipped: true }
    }

    try {
      const { stdout } = await execFileAsync('npm', ['audit', '--json'], {
        cwd: this.cwd,
        timeout: 30_000,
      })
      return { vulnerabilities: parseNpmAudit(stdout), skipped: false }
    } catch (err: any) {
      // npm audit exits with code 1 when vulnerabilities are found — stdout still has valid JSON
      if (err.stdout) {
        return { vulnerabilities: parseNpmAudit(err.stdout as string), skipped: false }
      }
      // npm not found, network error, etc.
      return {
        vulnerabilities: [],
        skipped: true,
        error: String(err.message ?? err),
      }
    }
  }
}
