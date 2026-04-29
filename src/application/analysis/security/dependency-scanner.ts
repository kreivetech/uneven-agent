import * as fs from 'fs/promises'
import * as path from 'path'
import { SecurityFinding, Logger } from '../../../interfaces/index.js'
import { readFileSafe, semverLte } from '../../../utils/security-helpers.js'
import { JS_CVE_DB, PY_CVE_DB, RUST_CVE_DB, CveEntry } from '../../../utils/security-definitions.js'
import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

/**
 * Orchestrates dependency scanning for multiple ecosystems (Node, Python, Rust).
 */
export async function scanDependencies(logger: Logger, projectRoot: string = process.cwd()): Promise<SecurityFinding[]> {
  await logger.info('Dependencies: starting multi-ecosystem audit')
  
  const results = await Promise.allSettled([
    auditNodeDependencies(logger, projectRoot),
    auditPythonDependencies(logger, projectRoot),
    auditRustDependencies(logger, projectRoot)
  ])

  const findings: SecurityFinding[] = []
  results.forEach(res => {
    if (res.status === 'fulfilled') findings.push(...res.value)
  })

  await logger.info(`Dependencies: ${findings.length} total vulnerabilities found`)
  return findings
}

/**
 * Compatibility wrapper for the main orchestrator (Analyzer.ts calls this separately sometimes)
 */
export async function scanDependenciesExpanded(logger: Logger, projectRoot: string = process.cwd()): Promise<SecurityFinding[]> {
    return scanDependencies(logger, projectRoot)
}

/* ── NODE.JS (NPM) AUDIT ────────────────────────────────────────────────── */

async function auditNodeDependencies(logger: Logger, projectRoot: string): Promise<SecurityFinding[]> {
  const findings: SecurityFinding[] = []
  const pkgPath = path.join(projectRoot, 'package.json')
  
  const content = await readFileSafe(pkgPath)
  if (!content) return []

  try {
    const pkg = JSON.parse(content)
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
    
    // 1. Manual CVE Matching (Fast)
    findings.push(...matchCves(deps, JS_CVE_DB, 'package.json'))

    // 2. npm audit Integration (Deep)
    findings.push(...await runNpmAudit(projectRoot, logger))

  } catch (e) {
    await logger.error(`Node Audit: failed to parse package.json: ${e}`)
  }

  return findings
}

async function runNpmAudit(projectRoot: string, logger: Logger): Promise<SecurityFinding[]> {
    const findings: SecurityFinding[] = []
    try {
        const { stdout } = await execFileAsync('npm', ['audit', '--json'], { cwd: projectRoot, timeout: 15000 })
        findings.push(...parseNpmAuditOutput(stdout))
    } catch (err: any) {
        // npm audit returns non-zero if vulnerabilities are found
        if (err.stdout) {
            findings.push(...parseNpmAuditOutput(err.stdout))
        } else {
            await logger.warn('Node Audit: npm audit command failed or timed out')
        }
    }
    return findings
}

function parseNpmAuditOutput(json: string): SecurityFinding[] {
    const findings: SecurityFinding[] = []
    try {
        const audit = JSON.parse(json)
        const vulnerabilities = audit.vulnerabilities ?? audit.advisories ?? {}
        for (const [, v] of Object.entries(vulnerabilities as Record<string, any>)) {
            findings.push({
                severity: (v.severity as any) || 'medium',
                type: `npm audit: ${v.name || 'dependency'}`,
                file: 'package.json',
                message: v.title || v.overview || `Vulnerability found in ${v.name}`,
                recommendation: v.recommendation || 'Run npm audit fix',
                cvss: v.cvss?.score
            })
        }
    } catch { /* ignore parse errors */ }
    return findings
}

/* ── PYTHON AUDIT ───────────────────────────────────────────────────────── */

async function auditPythonDependencies(logger: Logger, projectRoot: string): Promise<SecurityFinding[]> {
  const findings: SecurityFinding[] = []
  const reqFiles = ['requirements.txt', 'requirements-dev.txt', 'requirements/base.txt']
  
  for (const file of reqFiles) {
    const content = await readFileSafe(path.join(projectRoot, file))
    if (!content) continue

    const deps: Record<string, string> = {}
    content.split('\n').forEach(line => {
        const m = /^([a-z][a-z0-9_-]*)\s*(?:==|<=|>=|~=)\s*([\d.]+)/i.exec(line.trim())
        if (m) deps[m[1].toLowerCase()] = m[2]
    })

    findings.push(...matchCves(deps, PY_CVE_DB, file))
  }
  return findings
}

/* ── RUST AUDIT ─────────────────────────────────────────────────────────── */

async function auditRustDependencies(logger: Logger, projectRoot: string): Promise<SecurityFinding[]> {
  const cargoPath = path.join(projectRoot, 'Cargo.toml')
  const content = await readFileSafe(cargoPath)
  if (!content) return []

  const deps: Record<string, string> = {}
  let inDeps = false
  content.split('\n').forEach(line => {
      if (/^\[(?:dependencies|dev-dependencies|build-dependencies)\]/.test(line)) { inDeps = true; return }
      if (/^\[/.test(line)) { inDeps = false; return }
      if (!inDeps) return

      const m = /^([a-z][a-z0-9_-]*)\s*=\s*"([^"]+)"/.exec(line)
      if (m) deps[m[1].toLowerCase()] = m[2].replace(/^[^0-9]*/, '')
  })

  return matchCves(deps, RUST_CVE_DB, 'Cargo.toml')
}

/* ── GENERIC HELPERS ────────────────────────────────────────────────────── */

function matchCves(deps: Record<string, string>, db: CveEntry[], fileName: string): SecurityFinding[] {
    const findings: SecurityFinding[] = []
    for (const [name, version] of Object.entries(deps)) {
        const entry = db.find(e => 
            e.name === name && 
            (!e.affectedPrefix || version.startsWith(e.affectedPrefix)) &&
            semverLte(version, e.maxAffected)
        )
        if (entry) {
            findings.push({
                severity: entry.severity,
                type: `CVE: ${entry.cve}`,
                file: fileName,
                message: entry.message,
                recommendation: entry.fix,
                cvss: entry.cvss,
                match: name
            })
        }
    }
    return findings
}
