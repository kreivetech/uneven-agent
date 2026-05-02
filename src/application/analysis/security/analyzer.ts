import { Logger, Severity, SecurityFinding } from '../../../interfaces/index.js'
import { collectFiles, dedup } from '../../../utils/security-helpers.js'

// Sub-scanners
import { scanSecrets, scanEntropySecrets } from './secrets-scanner.js'
import { scanOWASP, scanInjections } from './owasp-scanner.js'
import { scanDependencies, scanDependenciesExpanded } from './dependency-scanner.js'
import { scanConfigurations } from './config-scanner.js'
import { scanHeaders } from './header-scanner.js'

// Phase 4 / Advanced Audit
import { SupplyChainAuditor } from '../supply-chain-auditor.js'
import { LLMSecurityReviewer } from '../llm-security-reviewer.js'

/**
 * Main Security Analyzer class.
 * Orchestrates Phase 1 (Static) and Phase 2 (Infrastructure) security audits.
 * Optimized for resilience and clean architecture.
 */
export class SecurityAnalyzer {
  constructor(
    private logger: Logger, 
    private projectRoot: string = process.cwd(),
    private inferFn?: (prompt: string) => Promise<string>
  ) {}

  /**
   * Runs a complete security audit (Phase 1 + Phase 2 + Supply Chain).
   * Orchestrates multiple scanners in parallel with error resilience.
   */
  async runFullAudit(dirs: string[]): Promise<SecurityFinding[]> {
    await this.logger.info('Security: starting full audit pipeline (Static + Infra + Supply Chain)')
    
    const supplyChain = new SupplyChainAuditor(this.logger, this.projectRoot)

    const scannerTasks = [
      () => scanSecrets(dirs, collectFiles, this.logger),
      () => scanEntropySecrets(dirs, collectFiles, this.logger),
      () => scanOWASP(dirs, collectFiles, this.logger),
      () => scanInjections(dirs, collectFiles, this.logger),
      () => scanConfigurations(dirs, collectFiles, this.logger),
      () => scanDependencies(this.logger, this.projectRoot),
      () => scanHeaders(dirs, collectFiles, this.logger, this.projectRoot),
      () => supplyChain.audit(),
    ]

    // Execute all scanners in parallel. Use allSettled to ensure one failure doesn't stop the audit.
    const results = await Promise.allSettled(scannerTasks.map(task => task()))
    
    let allFindings: SecurityFinding[] = []
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        allFindings.push(...result.value)
      } else {
        this.logger.error(`Security: Scanner #${index} failed: ${result.reason}`)
      }
    })

    // Deduplicate and sort
    allFindings = this.deduplicateFindings(allFindings)

    /* ── PHASE 4: LLM REVIEW (Optional) ────────────────────────────────── */
    if (this.inferFn && allFindings.length > 0) {
        const reviewer = new LLMSecurityReviewer(this.logger, this.inferFn)
        allFindings = await reviewer.reviewFindings(allFindings)
    }

    const sorted = this.sortBySeverity(allFindings)

    await this.logger.info(
      `Security audit complete: ${sorted.length} findings ` +
      `(${sorted.filter(f => f.severity === 'critical').length} critical, ` +
      `${sorted.filter(f => f.severity === 'high').length} high)`
    )

    return sorted
  }

  /* ── COMPATIBILITY WRAPPERS ────────────────────────────────────────────── */

  async scanSecrets(dirs: string[]): Promise<SecurityFinding[]> {
    return scanSecrets(dirs, collectFiles, this.logger)
  }

  async scanEntropySecrets(dirs: string[]): Promise<SecurityFinding[]> {
    return scanEntropySecrets(dirs, collectFiles, this.logger)
  }

  async scanOWASP(dirs: string[]): Promise<SecurityFinding[]> {
    return scanOWASP(dirs, collectFiles, this.logger)
  }

  async scanInjections(dirs: string[]): Promise<SecurityFinding[]> {
    return scanInjections(dirs, collectFiles, this.logger)
  }

  async scanConfigurations(dirs: string[]): Promise<SecurityFinding[]> {
    return scanConfigurations(dirs, collectFiles, this.logger)
  }

  async scanDependencies(): Promise<SecurityFinding[]> {
    return scanDependencies(this.logger, this.projectRoot)
  }

  async scanDependenciesExpanded(): Promise<SecurityFinding[]> {
    return scanDependenciesExpanded(this.logger, this.projectRoot)
  }

  async scanHeaders(dirs: string[] = [this.projectRoot]): Promise<SecurityFinding[]> {
    return scanHeaders(dirs, collectFiles, this.logger, this.projectRoot)
  }

  async scanSupplyChain(): Promise<SecurityFinding[]> {
    return new SupplyChainAuditor(this.logger, this.projectRoot).audit()
  }

  /* ── HELPERS ────────────────────────────────────────────────────────────── */

  private deduplicateFindings(findings: SecurityFinding[]): SecurityFinding[] {
    return dedup(findings, (f) => 
      `${f.type}|${f.file ?? ''}|${f.line ?? 0}|${f.match ?? ''}`
    )
  }

  private sortBySeverity(findings: SecurityFinding[]): SecurityFinding[] {
    const order: Record<Severity, number> = { 
      critical: 0, 
      high: 1, 
      medium: 2, 
      low: 3, 
      info: 4 
    }
    return [...findings].sort((a, b) => 
      (order[a.severity as Severity] ?? 99) - (order[b.severity as Severity] ?? 99)
    )
  }
}
