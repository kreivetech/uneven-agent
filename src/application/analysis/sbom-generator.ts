import * as fs from 'fs/promises'
import * as path from 'path'
import { Logger, SecurityFinding } from '../../interfaces/index.js'
import { 
  CycloneDXBOM, 
  CycloneDXComponent, 
  CycloneDXVulnerability 
} from '../../interfaces/sbom.js'
import { 
  urnUuid, 
  normalizeLicense, 
  mapIntegrityToCycloneHash,
  parsePythonRequirements,
  parseCargoDeps,
  parseCargoLock,
  parsePoetryLock
} from '../../utils/sbom-helpers.js'

/**
 * SBOMGenerator — generates a high-fidelity CycloneDX 1.4 bill of materials.
 * Features: VEX, Dependency graph, multi-ecosystem lockfile analysis, and External References.
 */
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
    await this.logger.info('SBOM: generating high-fidelity CycloneDX 1.4 report...')

    const packageJson = await this.readJson(path.join(this.cwd, 'package.json'))
    const npmLock = await this.readJson(path.join(this.cwd, 'package-lock.json'))

    const projectName = packageJson?.name ?? path.basename(this.cwd)
    const projectVersion = packageJson?.version
    const unevenVersion = await this.getUnevenVersion()

    const components: CycloneDXComponent[] = []
    const componentRefs = new Map<string, string>()
    const dependencies: Array<{ ref: string; dependsOn: string[] }> = []

    const rootRef = `pkg:npm/${encodeURIComponent(projectName)}@${projectVersion ?? '0.0.0'}`
    const rootDeps: string[] = []

    await this.processNpmEcosystem(packageJson, npmLock, components, componentRefs, dependencies, rootDeps)
    await this.processPythonEcosystem(components, rootDeps)
    await this.processRustEcosystem(components, dependencies, rootDeps)

    if (rootDeps.length > 0) {
      dependencies.unshift({ ref: rootRef, dependsOn: rootDeps })
    }

    const vulnerabilities = this.mapFindingsToVulns(findings, componentRefs)

    const bom: CycloneDXBOM = {
      bomFormat: 'CycloneDX',
      specVersion: '1.4',
      serialNumber: urnUuid(),
      version: 1,
      metadata: {
        timestamp: new Date().toISOString(),
        tools: [{ vendor: 'Uneven', name: 'uneven-ai', version: unevenVersion }],
        component: { type: 'application', name: projectName, version: projectVersion, 'bom-ref': rootRef },
      },
      components,
      vulnerabilities,
      dependencies,
    }

    await fs.mkdir(this.outputDir, { recursive: true })
    const outputPath = path.join(this.outputDir, 'sbom.json')
    await fs.writeFile(outputPath, JSON.stringify(bom, null, 2), 'utf-8')

    await this.logSummary(components, vulnerabilities, outputPath)
    return outputPath
  }

  private async processNpmEcosystem(
    packageJson: any,
    lockFile: any,
    components: CycloneDXComponent[],
    refs: Map<string, string>,
    graph: Array<{ ref: string; dependsOn: string[] }>,
    rootDeps: string[]
  ): Promise<void> {
    if (!packageJson && !lockFile) return

    const packages = lockFile?.packages ?? lockFile?.dependencies ?? {}
    
    for (const [rawKey, meta] of Object.entries(packages as Record<string, any>)) {
      if (!rawKey) {
        if (meta.dependencies) {
          Object.keys(meta.dependencies).forEach(d => rootDeps.push(this.getNpmPurl(d, meta.dependencies[d])))
        }
        continue
      }

      const name = rawKey.replace(/^node_modules\//, '').split('/node_modules/').pop() ?? rawKey
      const version = meta?.version ?? 'unknown'
      const purl = this.getNpmPurl(name, version)
      
      refs.set(name, purl)

      const comp: CycloneDXComponent = {
        type: 'library',
        name,
        version,
        purl,
        'bom-ref': purl,
        licenses: normalizeLicense(meta?.license),
        scope: name in (packageJson?.devDependencies ?? {}) ? 'excluded' : 'required',
        externalReferences: this.extractNpmRefs(name, meta)
      }

      const hash = mapIntegrityToCycloneHash(meta?.integrity)
      if (hash) comp.hashes = [hash]

      components.push(comp)

      const deps = meta.dependencies ?? meta.requires
      if (deps) {
        graph.push({
          ref: purl,
          dependsOn: Object.keys(deps).map(d => this.getNpmPurl(d, deps[d]))
        })
      }
    }
  }

  private async processPythonEcosystem(components: CycloneDXComponent[], rootDeps: string[]): Promise<void> {
    const poetryLock = await this.readFileSafe(path.join(this.cwd, 'poetry.lock'))
    if (poetryLock) {
      const deps = parsePoetryLock(poetryLock)
      for (const dep of deps) {
        const purl = `pkg:pypi/${dep.name.toLowerCase()}@${dep.version}`
        components.push({ 
          type: 'library', name: dep.name, version: dep.version, purl, 'bom-ref': purl,
          externalReferences: [{ type: 'website', url: `https://pypi.org/project/${dep.name.toLowerCase()}/` }]
        })
        rootDeps.push(purl)
      }
      return
    }

    for (const file of ['requirements.txt', 'requirements-dev.txt']) {
      const content = await this.readFileSafe(path.join(this.cwd, file))
      if (!content) continue
      const pyDeps = parsePythonRequirements(content)
      for (const dep of pyDeps) {
        const purl = `pkg:pypi/${dep.name.toLowerCase()}@${dep.version}`
        components.push({ 
          type: 'library', name: dep.name, version: dep.version, purl, 'bom-ref': purl,
          externalReferences: [{ type: 'website', url: `https://pypi.org/project/${dep.name.toLowerCase()}/` }]
        })
        rootDeps.push(purl)
      }
    }
  }

  private async processRustEcosystem(
    components: CycloneDXComponent[],
    graph: Array<{ ref: string; dependsOn: string[] }>,
    rootDeps: string[]
  ): Promise<void> {
    const cargoLock = await this.readFileSafe(path.join(this.cwd, 'Cargo.lock'))
    if (cargoLock) {
      const deps = parseCargoLock(cargoLock)
      for (const dep of deps) {
        const purl = `pkg:cargo/${dep.name}@${dep.version}`
        const comp: CycloneDXComponent = { 
          type: 'library', name: dep.name, version: dep.version, purl, 'bom-ref': purl,
          externalReferences: [{ type: 'website', url: `https://crates.io/crates/${dep.name}` }]
        }
        if (dep.hash) comp.hashes = [{ alg: 'SHA-256', content: dep.hash }]
        components.push(comp)

        if (dep.deps && dep.deps.length > 0) {
          graph.push({ ref: purl, dependsOn: dep.deps.map(d => `pkg:cargo/${d}`) })
        }
      }
      return
    }
  }

  private mapFindingsToVulns(findings: SecurityFinding[], refs: Map<string, string>): CycloneDXVulnerability[] {
    return findings
      .filter(f => f.type.startsWith('CVE:') && f.cvss && f.cvss > 0)
      .map(f => {
        const cveId = /CVE-\d{4}-\d+/.exec(f.type)?.[0] ?? f.type
        const pkgName = f.match ?? ''
        const bomRef = refs.get(pkgName) ?? pkgName
        const isFalsePositive = (f as any).llmVerdict === 'false_positive'

        return {
          id: cveId,
          source: { name: 'NVD', url: `https://nvd.nist.gov/vuln/detail/${cveId}` },
          ratings: [{ score: f.cvss!, severity: f.severity, method: 'CVSSv3' }],
          description: f.message,
          recommendation: f.recommendation,
          affects: [{ ref: bomRef }],
          analysis: {
            state: isFalsePositive ? 'not_affected' : 'under_investigation',
            justification: isFalsePositive ? 'code_not_reachable' : undefined,
            detail: (f as any).llmNote ?? 'Analysis provided by Uneven AI Security Reviewer.'
          }
        }
      })
  }

  private extractNpmRefs(name: string, meta: any): CycloneDXComponent['externalReferences'] {
    const refs: CycloneDXComponent['externalReferences'] = []
    if (meta.homepage) refs.push({ type: 'website', url: meta.homepage })
    const repo = meta.repository?.url ?? meta.repository
    if (typeof repo === 'string') {
      const cleanRepo = repo.replace(/^git\+/, '').replace(/\.git$/, '')
      if (cleanRepo.startsWith('http')) refs.push({ type: 'vcs', url: cleanRepo })
    }
    if (refs.length === 0) {
      refs.push({ type: 'distribution', url: `https://www.npmjs.com/package/${name}` })
    }
    return refs
  }

  private getNpmPurl(name: string, version: string): string {
    return `pkg:npm/${encodeURIComponent(name)}@${version.replace(/^[^0-9]*/, '')}`
  }

  private async getUnevenVersion(): Promise<string> {
    try {
      const pkg = await this.readJson(new URL('../../../package.json', import.meta.url).pathname)
      return pkg?.version ?? '1.1.9'
    } catch { return '1.1.9' }
  }

  private async readJson(p: string): Promise<any | null> {
    try { return JSON.parse(await fs.readFile(p, 'utf-8')) } catch { return null }
  }

  private async readFileSafe(p: string): Promise<string | null> {
    try { return await fs.readFile(p, 'utf-8') } catch { return null }
  }

  private async logSummary(components: CycloneDXComponent[], vulns: CycloneDXVulnerability[], path: string): Promise<void> {
    const stats = { total: components.length, vulnerabilities: vulns.length }
    await this.logger.info(`SBOM: ${stats.total} components, ${stats.vulnerabilities} CVEs — ${path}`)
  }
}
