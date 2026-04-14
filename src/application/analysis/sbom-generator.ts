/**
 * SBOM Generator — Phase 4
 *
 * Generates a Software Bill of Materials in CycloneDX 1.4 JSON format.
 * Industry standard used by GitHub, OWASP, NIST, and most CI/CD pipelines.
 *
 * Output: .uneven/sbom.json
 *
 * Includes:
 *   - All npm dependencies (direct + transitive) with name, version, purl, license
 *   - Python packages from requirements.txt
 *   - Rust crates from Cargo.toml
 *   - Linked vulnerabilities from SecurityFinding list
 *   - Metadata: project name, timestamp, Uneven version, component counts
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import * as crypto from 'crypto'
import { Logger } from '../../infrastructure/index.js'
import { type SecurityFinding } from './security-analyzer.js'

// ─── CycloneDX types (subset) ─────────────────────────────────────────────────

interface CycloneDXHash {
  alg: 'SHA-1' | 'SHA-256' | 'SHA-512'
  content: string
}

interface CycloneDXLicense {
  license: { id?: string; name?: string }
}

interface CycloneDXComponent {
  type: 'library' | 'application' | 'framework'
  name: string
  version: string
  purl: string
  description?: string
  licenses?: CycloneDXLicense[]
  hashes?: CycloneDXHash[]
  supplier?: string
  scope?: 'required' | 'optional' | 'excluded'
  modified?: boolean
}

interface CycloneDXVulnerability {
  id: string
  source?: { name: string; url?: string }
  ratings?: Array<{ score: number; severity: string; method: string }>
  description: string
  recommendation: string
  affects: Array<{ ref: string }>
}

interface CycloneDXBOM {
  bomFormat: 'CycloneDX'
  specVersion: '1.4'
  serialNumber: string
  version: number
  metadata: {
    timestamp: string
    tools: Array<{ vendor: string; name: string; version: string }>
    component: { type: 'application'; name: string; version?: string }
  }
  components: CycloneDXComponent[]
  vulnerabilities: CycloneDXVulnerability[]
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function readJson(p: string): Promise<any | null> {
  try { return JSON.parse(await fs.readFile(p, 'utf-8')) } catch { return null }
}

function normalizeLicense(spdx: string | undefined): CycloneDXLicense[] {
  if (!spdx) return []
  // Handle "MIT OR Apache-2.0" style
  return spdx.split(/\s+OR\s+/i).map(id => ({ license: { id: id.trim() } }))
}

function urnUuid(): string {
  const hex = crypto.randomBytes(16).toString('hex')
  return `urn:uuid:${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-${hex.slice(16,20)}-${hex.slice(20,32)}`
}

// ─── Main class ───────────────────────────────────────────────────────────────

export class SBOMGenerator {
  private logger: Logger
  private cwd: string
  private outputDir: string

  constructor(logger: Logger, cwd: string = process.cwd(), outputDir: string = '.uneven') {
    this.logger = logger
    this.cwd = cwd
    this.outputDir = path.join(cwd, outputDir)
  }

  async generate(findings: SecurityFinding[]): Promise<string> {
    await this.logger.info('SBOM: generating CycloneDX 1.4 bill of materials')

    const packageJson = await readJson(path.join(this.cwd, 'package.json'))
    const lockFile    = await readJson(path.join(this.cwd, 'package-lock.json'))

    const projectName    = packageJson?.name ?? path.basename(this.cwd)
    const projectVersion = packageJson?.version

    let unevenVersion = '0.13.0'
    try {
      const pkg = await readJson(new URL('../../../package.json', import.meta.url).pathname)
      unevenVersion = pkg?.version ?? unevenVersion
    } catch { /* use default */ }

    const components: CycloneDXComponent[] = []
    const componentRefs = new Map<string, string>()  // pkgName → bom-ref

    // ── npm packages ──────────────────────────────────────────────────────────
    if (lockFile) {
      const packages: Record<string, any> = lockFile.packages ?? lockFile.dependencies ?? {}

      for (const [rawKey, meta] of Object.entries(packages)) {
        if (!rawKey) continue  // root entry in v2/v3
        const name = rawKey.replace(/^node_modules\//, '').split('/node_modules/').pop() ?? rawKey
        const version: string = meta?.version ?? 'unknown'
        const purl = `pkg:npm/${encodeURIComponent(name)}@${version}`
        const bomRef = `npm-${name.replace(/[^a-zA-Z0-9-]/g, '-')}-${version}`

        componentRefs.set(name, bomRef)

        const comp: CycloneDXComponent = {
          type: 'library',
          name,
          version,
          purl,
          licenses: normalizeLicense(meta?.license),
          scope: name in (packageJson?.devDependencies ?? {}) ? 'excluded' : 'required',
        }

        // Integrity hash from lockfile
        if (meta?.integrity) {
          const [alg, b64] = (meta.integrity as string).split('-')
          if (alg && b64) {
            const algMap: Record<string, CycloneDXHash['alg']> = {
              sha1: 'SHA-1', sha256: 'SHA-256', sha512: 'SHA-512',
            }
            const cycloneAlg = algMap[alg.toLowerCase()]
            if (cycloneAlg) {
              comp.hashes = [{ alg: cycloneAlg, content: b64 }]
            }
          }
        }

        components.push(comp)
      }
    } else if (packageJson) {
      // No lockfile — use package.json deps only
      const allDeps = {
        ...(packageJson.dependencies ?? {}),
        ...(packageJson.devDependencies ?? {}),
      }
      for (const [name, vRange] of Object.entries(allDeps as Record<string, string>)) {
        const version = vRange.replace(/^[^0-9]*/, '')
        const purl = `pkg:npm/${encodeURIComponent(name)}@${version}`
        components.push({ type: 'library', name, version, purl })
      }
    }

    // ── Python packages ───────────────────────────────────────────────────────
    for (const reqFile of ['requirements.txt', 'requirements-dev.txt']) {
      const content = await this.readFileSafe(path.join(this.cwd, reqFile))
      if (!content) continue

      for (const line of content.split('\n')) {
        const m = /^([a-z][a-z0-9_-]*)\s*(?:==|<=|>=|~=|!=)\s*([\d.]+)/i.exec(line.trim())
        if (!m) continue
        const [, name, version] = m
        components.push({
          type: 'library',
          name,
          version,
          purl: `pkg:pypi/${name.toLowerCase()}@${version}`,
        })
      }
    }

    // ── Rust crates ───────────────────────────────────────────────────────────
    const cargoContent = await this.readFileSafe(path.join(this.cwd, 'Cargo.toml'))
    if (cargoContent) {
      let inDeps = false
      for (const line of cargoContent.split('\n')) {
        if (/^\[(?:dependencies|dev-dependencies)\]/.test(line)) { inDeps = true; continue }
        if (/^\[/.test(line)) { inDeps = false; continue }
        if (!inDeps) continue
        const m = /^([a-z][a-z0-9_-]*)\s*=\s*"([^"]+)"/.exec(line)
        if (!m) continue
        const [, name, version] = m
        components.push({
          type: 'library',
          name,
          version: version.replace(/^[^0-9]*/, ''),
          purl: `pkg:cargo/${name}@${version.replace(/^[^0-9]*/, '')}`,
        })
      }
    }

    // ── Map findings to vulnerabilities ───────────────────────────────────────
    const vulnerabilities: CycloneDXVulnerability[] = findings
      .filter(f => f.type.startsWith('CVE:') && f.cvss && f.cvss > 0)
      .map(f => {
        const cveId = /CVE-\d{4}-\d+/.exec(f.type)?.[0] ?? f.type
        const pkgName = f.match ?? ''
        const bomRef = componentRefs.get(pkgName) ?? pkgName

        return {
          id: cveId,
          source: { name: 'NVD', url: `https://nvd.nist.gov/vuln/detail/${cveId}` },
          ratings: f.cvss ? [{
            score: f.cvss,
            severity: f.severity,
            method: 'CVSSv3',
          }] : undefined,
          description: f.message,
          recommendation: f.recommendation,
          affects: bomRef ? [{ ref: bomRef }] : [],
        }
      })

    // ── Assemble BOM ──────────────────────────────────────────────────────────
    const bom: CycloneDXBOM = {
      bomFormat: 'CycloneDX',
      specVersion: '1.4',
      serialNumber: urnUuid(),
      version: 1,
      metadata: {
        timestamp: new Date().toISOString(),
        tools: [{ vendor: 'Uneven', name: 'uneven-ai', version: unevenVersion }],
        component: { type: 'application', name: projectName, version: projectVersion },
      },
      components,
      vulnerabilities,
    }

    // ── Write output ──────────────────────────────────────────────────────────
    await fs.mkdir(this.outputDir, { recursive: true })
    const outputPath = path.join(this.outputDir, 'sbom.json')
    await fs.writeFile(outputPath, JSON.stringify(bom, null, 2), 'utf-8')

    const summary = {
      total: components.length,
      npm: components.filter(c => c.purl.startsWith('pkg:npm')).length,
      python: components.filter(c => c.purl.startsWith('pkg:pypi')).length,
      rust: components.filter(c => c.purl.startsWith('pkg:cargo')).length,
      vulnerabilities: vulnerabilities.length,
    }

    await this.logger.info(
      `SBOM: ${summary.total} components (${summary.npm} npm, ${summary.python} python, ${summary.rust} rust), ` +
      `${summary.vulnerabilities} CVEs — ${outputPath}`
    )

    return outputPath
  }

  private async readFileSafe(p: string): Promise<string | null> {
    try { return await fs.readFile(p, 'utf-8') } catch { return null }
  }
}
