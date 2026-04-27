import * as fs from 'fs/promises'
import { Logger } from '../../../infrastructure/index.js'
import { SecurityFinding } from './types.js'
import { walkDir, dedup } from './utils.js'
import { scanSecrets, scanEntropySecrets } from './secrets-scanner.js'
import { scanOWASP, scanInjections } from './owasp-scanner.js'
import { scanDependencies, scanDependenciesExpanded } from './dependency-scanner.js'
import { scanConfigurations } from './config-scanner.js'
import { scanHeaders } from './header-scanner.js'

/**
 * Main Security Analyzer class.
 * Orchestrates Phase 1 and Phase 2 security audits.
 */
export class SecurityAnalyzer {
  private logger: Logger

  constructor(logger: Logger, private projectRoot: string = process.cwd()) {
    this.logger = logger
  }

  /**
   * Runs a complete security audit (Phase 1 + Phase 2).
   */
  async runFullAudit(dirs: string[]): Promise<SecurityFinding[]> {
    await this.logger.info('Security: running full audit (Phase 1 + Phase 2)')
    
    // Bind collectFiles to this instance for scanners
    const collectFiles = this.collectFiles.bind(this)

    const [secrets, entropy, owasp, injections, configs, deps, depsExpanded, headers] = await Promise.all([
      scanSecrets(dirs, collectFiles, this.logger),
      scanEntropySecrets(dirs, collectFiles, this.logger),
      scanOWASP(dirs, collectFiles, this.logger),
      scanInjections(dirs, collectFiles, this.logger),
      scanConfigurations(dirs, collectFiles, this.logger),
      scanDependencies(this.logger, this.projectRoot),
      scanDependenciesExpanded(this.logger, this.projectRoot),
      scanHeaders(dirs, collectFiles, this.logger, this.projectRoot),
    ])

    const all = dedup([
        ...secrets, ...entropy, ...owasp, ...injections, 
        ...configs, ...deps, ...depsExpanded, ...headers
    ])
    
    const order: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }
    all.sort((a, b) => order[a.severity] - order[b.severity])

    await this.logger.info(
      `Security audit complete: ${all.length} findings ` +
      `(${all.filter(f => f.severity === 'critical').length} critical, ` +
      `${all.filter(f => f.severity === 'high').length} high)`
    )
    return all
  }

  // Wrapper methods for individual scans to maintain backwards compatibility

  async scanSecrets(dirs: string[]): Promise<SecurityFinding[]> {
    return scanSecrets(dirs, this.collectFiles.bind(this), this.logger)
  }

  async scanEntropySecrets(dirs: string[]): Promise<SecurityFinding[]> {
    return scanEntropySecrets(dirs, this.collectFiles.bind(this), this.logger)
  }

  async scanOWASP(dirs: string[]): Promise<SecurityFinding[]> {
    return scanOWASP(dirs, this.collectFiles.bind(this), this.logger)
  }

  async scanInjections(dirs: string[]): Promise<SecurityFinding[]> {
    return scanInjections(dirs, this.collectFiles.bind(this), this.logger)
  }

  async scanConfigurations(dirs: string[]): Promise<SecurityFinding[]> {
    return scanConfigurations(dirs, this.collectFiles.bind(this), this.logger)
  }

  async scanDependencies(): Promise<SecurityFinding[]> {
    return scanDependencies(this.logger, this.projectRoot)
  }

  async scanDependenciesExpanded(): Promise<SecurityFinding[]> {
    return scanDependenciesExpanded(this.logger, this.projectRoot)
  }

  async scanHeaders(dirs: string[] = [this.projectRoot]): Promise<SecurityFinding[]> {
    return scanHeaders(dirs, this.collectFiles.bind(this), this.logger, this.projectRoot)
  }

  /**
   * Internal: collect files from dirs.
   */
  private async collectFiles(dirs: string[]): Promise<string[]> {
    const all: string[] = []
    for (const dir of dirs) {
      try {
        const stat = await fs.stat(dir)
        if (stat.isFile()) {
          all.push(dir)
        } else {
          await walkDir(dir, all)
        }
      } catch { /* skip inaccessible */ }
    }
    return all
  }
}
