import * as fs from 'fs/promises'
import * as path from 'path'
import { Logger, SecurityFinding } from '../../interfaces/index.js'
import { POPULAR_PACKAGES, DANGEROUS_HOOKS } from '../../utils/security-definitions.js'
import { editDistance } from '../../utils/security-helpers.js'

/**
 * SupplyChainAuditor — Detects tampering, phantom packages, and typosquatting in dependencies.
 * Refactored for clean architecture, centralized IOCs, and modular helpers.
 */
export class SupplyChainAuditor {
  private logger: Logger
  private cwd: string

  constructor(logger: Logger, cwd: string = process.cwd()) {
    this.logger = logger
    this.cwd = cwd
  }

  /**
   * Performs a comprehensive supply chain audit of the project's dependencies.
   */
  async audit(): Promise<SecurityFinding[]> {
    await this.logger.info('SupplyChain: starting comprehensive audit...')
    const findings: SecurityFinding[] = []

    const packageJson = await this.readJson(path.join(this.cwd, 'package.json'))
    if (!packageJson) return []

    const lockFile = await this.readJson(path.join(this.cwd, 'package-lock.json'))
    const installedPkgs = await this.readDir(path.join(this.cwd, 'node_modules'))

    const declaredDeps = new Set<string>([
      ...Object.keys(packageJson.dependencies ?? {}),
      ...Object.keys(packageJson.devDependencies ?? {}),
      ...Object.keys(packageJson.peerDependencies ?? {}),
      ...Object.keys(packageJson.optionalDependencies ?? {}),
    ])

    const lockedPkgs = this.extractLockedPackages(lockFile)
    await this.logger.info(`SupplyChain: analyzing ${installedPkgs.length} installed packages against ${declaredDeps.size} declared dependencies.`)

    for (const pkgName of installedPkgs) {
      if (pkgName.startsWith('@')) {
        const scopedPkgs = await this.readDir(path.join(this.cwd, 'node_modules', pkgName))
        for (const scoped of scopedPkgs) {
          await this.auditPackage(`${pkgName}/${scoped}`, declaredDeps, lockedPkgs, findings)
        }
      } else {
        await this.auditPackage(pkgName, declaredDeps, lockedPkgs, findings)
      }
    }

    await this.logger.info(`SupplyChain: audit complete. Found ${findings.length} potential anomalies.`)
    return findings
  }

  private async auditPackage(
    pkgName: string,
    declaredDeps: Set<string>,
    lockedPkgs: Map<string, string>,
    findings: SecurityFinding[]
  ): Promise<void> {
    const pkgDir = path.join(this.cwd, 'node_modules', pkgName)
    const pkgJson = await this.readJson(path.join(pkgDir, 'package.json'))
    if (!pkgJson) return

    const installedVersion = pkgJson.version ?? 'unknown'

    // 1. Detect Phantom Packages (installed but not declared/locked)
    if (!declaredDeps.has(pkgName) && !lockedPkgs.has(pkgName)) {
      findings.push({
        severity: 'high', cvss: 8.1,
        type: 'SupplyChain: Phantom Package',
        file: `node_modules/${pkgName}/package.json`,
        message: `Package "${pkgName}@${installedVersion}" is installed but absent from manifests — possible side-load or supply chain injection.`,
        recommendation: `Run "npm ls ${pkgName}" to trace the source. Remove if unauthorized.`,
        match: pkgName,
      })
      return
    }

    // 2. Detect Version Drift
    const lockedVersion = lockedPkgs.get(pkgName)
    if (lockedVersion && lockedVersion !== installedVersion) {
      findings.push({
        severity: 'medium', cvss: 5.9,
        type: 'SupplyChain: Version Drift',
        file: `node_modules/${pkgName}/package.json`,
        message: `Package "${pkgName}" version (${installedVersion}) differs from lockfile (${lockedVersion}).`,
        recommendation: 'Run "npm ci" to sync. Investigate if this was an unauthorized manual change.',
        match: `${lockedVersion} -> ${installedVersion}`,
      })
    }

    // 3. Detect Dangerous Lifecycle Scripts
    const scripts = pkgJson.scripts ?? {}
    const activeHooks = DANGEROUS_HOOKS.filter(h => h in scripts)
    if (activeHooks.length > 0) {
      this.analyzeLifecycleScripts(pkgName, scripts, activeHooks, declaredDeps.has(pkgName), findings)
    }

    // 4. Typosquatting Detection
    if (declaredDeps.has(pkgName)) {
      this.checkTyposquatting(pkgName, findings)
    }
  }

  private analyzeLifecycleScripts(
    pkgName: string,
    scripts: any,
    hooks: string[],
    isDirect: boolean,
    findings: SecurityFinding[]
  ): void {
    const scriptContent = hooks.map(h => `${h}: "${scripts[h]}"`).join(', ')
    const isSuspicious = hooks.some(h => 
      /curl\s|wget\s|fetch\s|exec\s*\(|spawn\s*\(|eval\s*\(|base64\s*-d|python\s|node\s+-e/.test(scripts[h] ?? '')
    )

    if (isSuspicious) {
      findings.push({
        severity: 'critical', cvss: 9.8,
        type: 'SupplyChain: Suspicious Lifecycle Script',
        file: `node_modules/${pkgName}/package.json`,
        message: `Package "${pkgName}" runs potentially malicious code during install: ${scriptContent.slice(0, 100)}...`,
        recommendation: 'Audit this package immediately. Use --ignore-scripts to mitigate.',
        match: pkgName,
      })
    } else if (!isDirect) {
      findings.push({
        severity: 'low', cvss: 3.5,
        type: 'SupplyChain: Transitive Package With Install Script',
        file: `node_modules/${pkgName}/package.json`,
        message: `Transitive dependency "${pkgName}" runs code at install time (${hooks.join(', ')}).`,
        recommendation: `Verify trust for "${pkgName}".`,
        match: pkgName,
      })
    }
  }

  private checkTyposquatting(pkgName: string, findings: SecurityFinding[]): void {
    if (pkgName.startsWith('@') || pkgName.length <= 3 || POPULAR_PACKAGES.includes(pkgName)) return

    for (const popular of POPULAR_PACKAGES) {
      if (pkgName === popular) continue
      const dist = editDistance(pkgName, popular, 2)
      if (dist > 0 && dist <= 2 && pkgName.length >= popular.length - 2) {
        findings.push({
          severity: 'high', cvss: 8.8,
          type: 'SupplyChain: Possible Typosquatting',
          file: 'package.json',
          message: `Package "${pkgName}" is suspiciously similar to popular package "${popular}" (dist: ${dist}).`,
          recommendation: `Confirm if you intended to install "${pkgName}" or if this is a typo.`,
          match: `${pkgName} ~ ${popular}`,
        })
        break
      }
    }
  }

  private extractLockedPackages(lockFile: any): Map<string, string> {
    const locked = new Map<string, string>()
    if (!lockFile) return locked

    const packages = lockFile.packages ?? lockFile.dependencies ?? {}
    for (const [key, meta] of Object.entries(packages as Record<string, any>)) {
      if (!key) continue
      const name = key.replace(/^node_modules\//, '').replace(/\/node_modules\/[^/]+$/, '')
      if (name && meta?.version) locked.set(name, meta.version)
    }
    return locked
  }

  private async readJson(p: string): Promise<any | null> {
    try { return JSON.parse(await fs.readFile(p, 'utf-8')) } catch { return null }
  }

  private async readDir(dir: string): Promise<string[]> {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true })
      return entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name)
    } catch { return [] }
  }
}
