import * as fs from 'fs/promises'
import * as path from 'path'
import { SecurityFinding } from './types.js'
import { readFileSafe, semverLte } from './utils.js'
import { Logger } from '../../../infrastructure/index.js'

/**
 * Known CVE entry for manual matching.
 */
interface CveEntry {
  name: string
  affectedPrefix: string
  maxAffected: string
  cve: string
  severity: SecurityFinding['severity']
  cvss: number
  message: string
  fix: string
}

const CVE_DB: CveEntry[] = [
  {
    name: 'lodash', maxAffected: '4.17.20', cve: 'CVE-2021-23337',
    affectedPrefix: '4.', severity: 'high', cvss: 7.2,
    message: 'lodash ≤4.17.20: prototype pollution via _.template and _.set',
    fix: 'Upgrade to lodash ≥4.17.21',
  },
  {
    name: 'minimist', maxAffected: '1.2.5', cve: 'CVE-2021-44906',
    affectedPrefix: '1.', severity: 'critical', cvss: 9.8,
    message: 'minimist ≤1.2.5: prototype pollution allows arbitrary code execution',
    fix: 'Upgrade to minimist ≥1.2.6',
  },
  {
    name: 'ua-parser-js', maxAffected: '0.7.28', cve: 'CVE-2021-27292',
    affectedPrefix: '0.', severity: 'high', cvss: 7.5,
    message: 'ua-parser-js ≤0.7.28: supply chain attack — malicious npm package published',
    fix: 'Upgrade to ua-parser-js ≥0.7.29',
  },
  {
    name: 'node-fetch', maxAffected: '2.6.6', cve: 'CVE-2022-0235',
    affectedPrefix: '2.', severity: 'high', cvss: 8.8,
    message: 'node-fetch ≤2.6.6: exposure of sensitive information to an unauthorized actor',
    fix: 'Upgrade to node-fetch ≥2.6.7 or ≥3.1.1',
  },
  {
    name: 'follow-redirects', maxAffected: '1.14.7', cve: 'CVE-2022-0536',
    affectedPrefix: '1.', severity: 'medium', cvss: 6.5,
    message: 'follow-redirects ≤1.14.7: exposure of sensitive information via Authorization header',
    fix: 'Upgrade to follow-redirects ≥1.14.8',
  },
  {
    name: 'axios', maxAffected: '0.21.1', cve: 'CVE-2021-3749',
    affectedPrefix: '0.', severity: 'high', cvss: 7.5,
    message: 'axios ≤0.21.1: server-side request forgery (SSRF) via crafted URLs',
    fix: 'Upgrade to axios ≥0.21.2',
  },
  {
    name: 'jsonwebtoken', maxAffected: '8.5.1', cve: 'CVE-2022-23539',
    affectedPrefix: '8.', severity: 'high', cvss: 7.6,
    message: 'jsonwebtoken ≤8.5.1: algorithm confusion — allows JWT forgery',
    fix: 'Upgrade to jsonwebtoken ≥9.0.0',
  },
  {
    name: 'express', maxAffected: '4.17.2', cve: 'CVE-2022-24999',
    affectedPrefix: '4.', severity: 'high', cvss: 7.5,
    message: 'express ≤4.17.2: open redirect via malformed URLs (via qs prototype pollution)',
    fix: 'Upgrade to express ≥4.18.0',
  },
  {
    name: 'marked', maxAffected: '4.0.9', cve: 'CVE-2022-21681',
    affectedPrefix: '4.', severity: 'high', cvss: 7.5,
    message: 'marked ≤4.0.9: ReDoS via malformed link labels',
    fix: 'Upgrade to marked ≥4.0.10',
  },
  {
    name: 'tar', maxAffected: '6.1.10', cve: 'CVE-2021-37713',
    affectedPrefix: '6.', severity: 'high', cvss: 8.6,
    message: 'tar ≤6.1.10: arbitrary file creation via crafted tar archive (path traversal)',
    fix: 'Upgrade to tar ≥6.1.11',
  },
]

/**
 * Scans package.json for known vulnerabilities and runs npm audit.
 */
export async function scanDependencies(logger: Logger, projectRoot: string = process.cwd()): Promise<SecurityFinding[]> {
  await logger.info('Dependencies: scanning package manifests')
  const findings: SecurityFinding[] = []

  const packageJsonPath = path.join(projectRoot, 'package.json')
  let installedDeps: Record<string, string> = {}

  try {
    const raw = await fs.readFile(packageJsonPath, 'utf-8')
    const pkg = JSON.parse(raw)
    installedDeps = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
    }
  } catch { /* no package.json */ }

  for (const [depName, depVersion] of Object.entries(installedDeps)) {
    const version = depVersion.replace(/^[^0-9]*/, '')
    const entry = CVE_DB.find(e => e.name === depName && e.affectedPrefix && version.startsWith(e.affectedPrefix))
    if (!entry) continue

    if (semverLte(version, entry.maxAffected)) {
      findings.push({
        severity: entry.severity,
        type: `CVE: ${entry.cve}`,
        file: 'package.json',
        message: entry.message,
        recommendation: entry.fix,
        cvss: entry.cvss,
        match: depName,
      })
    }
  }

  // npm audit integration
  try {
    const auditOutput = await new Promise<string>((resolve, reject) => {
      const { execFile } = require('child_process')
      execFile(
        'npm', ['audit', '--json'],
        { cwd: projectRoot, timeout: 15000, encoding: 'utf-8' },
        (err: any, stdout: string) => {
          if (err && !stdout) { reject(err); return }
          resolve(stdout ?? '')
        }
      )
    })
    const audit = JSON.parse(auditOutput)
    const vulnerabilities = audit.vulnerabilities ?? audit.advisories ?? {}

    for (const [, vuln] of Object.entries(vulnerabilities as Record<string, any>)) {
      const severity = vuln.severity as SecurityFinding['severity']
      if (!['critical', 'high', 'medium', 'low'].includes(severity)) continue

      const alreadyFound = findings.some(f => f.type.includes(vuln.name ?? ''))
      if (alreadyFound) continue

      findings.push({
        severity,
        type: `npm audit: ${vuln.name ?? 'Unknown'}`,
        file: 'package.json',
        message: vuln.title ?? vuln.overview ?? `Vulnerability in ${vuln.name}`,
        recommendation: vuln.recommendation ?? 'Run npm audit fix',
        cvss: vuln.cvss?.score,
      })
    }
  } catch { /* npm audit not available */ }

  await logger.info(`Dependencies: ${findings.length} findings`)
  return findings
}

/**
 * Scans Python (requirements.txt) and Rust (Cargo.toml) for known vulnerabilities.
 */
export async function scanDependenciesExpanded(logger: Logger, projectRoot: string = process.cwd()): Promise<SecurityFinding[]> {
  const findings: SecurityFinding[] = []

  // Python requirements.txt
  const reqFiles = ['requirements.txt', 'requirements-dev.txt', 'requirements/base.txt']
  for (const reqFile of reqFiles) {
    const content = await readFileSafe(path.join(projectRoot, reqFile))
    if (!content) continue

    type PyCVE = { pkg: string; maxVer: string; cve: string; severity: SecurityFinding['severity']; cvss: number; msg: string; fix: string }
    const PY_CVE: PyCVE[] = [
      { pkg: 'django', maxVer: '3.2.12', cve: 'CVE-2022-28347', severity: 'critical', cvss: 9.8, msg: 'Django ≤3.2.12: SQL injection via QuerySet.annotate(), aggregate(), extra()', fix: 'Upgrade to Django ≥3.2.13' },
      { pkg: 'flask', maxVer: '1.1.4', cve: 'CVE-2018-1000656', severity: 'high', cvss: 7.5, msg: 'Flask ≤1.1.4: Denial of Service via malformed JSON', fix: 'Upgrade to Flask ≥2.0.0' },
      { pkg: 'requests', maxVer: '2.27.0', cve: 'CVE-2023-32681', severity: 'medium', cvss: 6.1, msg: 'requests ≤2.27.0: proxy credentials leaked in redirects', fix: 'Upgrade to requests ≥2.31.0' },
      { pkg: 'pillow', maxVer: '9.0.1', cve: 'CVE-2022-22817', severity: 'critical', cvss: 9.8, msg: 'Pillow ≤9.0.1: remote code execution via crafted image', fix: 'Upgrade to Pillow ≥9.0.2' },
      { pkg: 'cryptography', maxVer: '38.0.3', cve: 'CVE-2023-0286', severity: 'high', cvss: 7.4, msg: 'cryptography ≤38.0.3: X.400 type confusion in GeneralName — heap read overflow', fix: 'Upgrade to cryptography ≥39.0.1' },
      { pkg: 'pyyaml', maxVer: '5.4.1', cve: 'CVE-2020-14343', severity: 'critical', cvss: 9.8, msg: 'PyYAML ≤5.4.1: arbitrary code execution via yaml.load() without Loader', fix: 'Upgrade to PyYAML ≥6.0 and use yaml.safe_load()' },
      { pkg: 'sqlalchemy', maxVer: '1.4.45', cve: 'CVE-2019-7164', severity: 'high', cvss: 7.5, msg: 'SQLAlchemy ≤1.4.45: SQL injection via order_by() with raw strings', fix: 'Upgrade to SQLAlchemy ≥2.0.0 and use text() for raw SQL' },
      { pkg: 'paramiko', maxVer: '2.10.3', cve: 'CVE-2022-24302', severity: 'medium', cvss: 5.9, msg: 'paramiko ≤2.10.3: race condition in private key file creation — credential theft', fix: 'Upgrade to paramiko ≥2.10.4' },
    ]

    for (const line of content.split('\n')) {
      const match = /^([a-z][a-z0-9_-]*)\s*(?:==|<=|>=|~=)\s*([\d.]+)/i.exec(line.trim())
      if (!match) continue
      const [, pkgName, version] = match
      const entry = PY_CVE.find(e => e.pkg === pkgName.toLowerCase())
      if (!entry) continue
      if (semverLte(version, entry.maxVer)) {
        findings.push({
          severity: entry.severity,
          type: `CVE: ${entry.cve}`,
          file: reqFile,
          message: entry.msg,
          recommendation: entry.fix,
          cvss: entry.cvss,
        })
      }
    }
  }

  // Rust Cargo.toml
  const cargoContent = await readFileSafe(path.join(projectRoot, 'Cargo.toml'))
  if (cargoContent) {
    type RustCVE = { crate: string; maxVer: string; cve: string; severity: SecurityFinding['severity']; cvss: number; msg: string; fix: string }
    const RUST_CVE: RustCVE[] = [
      { crate: 'openssl', maxVer: '0.10.47', cve: 'CVE-2022-0778', severity: 'high', cvss: 7.5, msg: 'openssl crate ≤0.10.47: infinite loop in BN_mod_sqrt() — DoS', fix: 'Upgrade to openssl ≥0.10.48' },
      { crate: 'hyper', maxVer: '0.14.17', cve: 'CVE-2021-21299', severity: 'medium', cvss: 5.9, msg: 'hyper ≤0.14.17: request smuggling via invalid Transfer-Encoding header', fix: 'Upgrade to hyper ≥0.14.18' },
      { crate: 'tokio', maxVer: '1.8.3', cve: 'CVE-2021-45710', severity: 'high', cvss: 8.1, msg: 'tokio ≤1.8.3: data race in JoinHandle — undefined behavior', fix: 'Upgrade to tokio ≥1.8.4' },
      { crate: 'serde_json', maxVer: '1.0.82', cve: 'CVE-2022-3602', severity: 'high', cvss: 7.5, msg: 'serde_json ≤1.0.82: stack overflow via deeply nested JSON', fix: 'Upgrade to serde_json ≥1.0.83' },
    ]

    let inDeps = false
    for (const line of cargoContent.split('\n')) {
      if (/^\[(?:dependencies|dev-dependencies|build-dependencies)\]/.test(line)) { inDeps = true; continue }
      if (/^\[/.test(line)) { inDeps = false; continue }
      if (!inDeps) continue

      const m = /^([a-z][a-z0-9_-]*)\s*=\s*"([^"]+)"/.exec(line)
      if (!m) continue
      const [, crateName, version] = m
      const v = version.replace(/^[^0-9]*/, '')
      const entry = RUST_CVE.find(e => e.crate === crateName)
      if (!entry) continue
      if (semverLte(v, entry.maxVer)) {
        findings.push({
          severity: entry.severity,
          type: `CVE: ${entry.cve}`,
          file: 'Cargo.toml',
          message: entry.msg,
          recommendation: entry.fix,
          cvss: entry.cvss,
        })
      }
    }
  }

  await logger.info(`CVE expanded: ${findings.length} additional dependency findings`)
  return findings
}
