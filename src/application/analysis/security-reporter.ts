import * as fs from 'fs/promises'
import * as path from 'path'
import { SecurityFinding, ReportOptions, ReportResult } from '../../interfaces/index.js'
import { buildSecurityHtmlReport } from '../../utils/dashboard-templates.js'
import { 
  buildSecurityMarkdownReport, 
  SEVERITY_ORDER, 
  SEVERITY_BADGE_HTML, 
  SEVERITY_EMOJI 
} from '../../utils/security-helpers.js'

/**
 * SecurityReporter — generates HTML and Markdown reports from SecurityFinding[].
 * Refactored for clean architecture, modular templates, and centralized severity metadata.
 */
export class SecurityReporter {
  private outputDir: string

  constructor(outputDir: string = '.uneven') {
    this.outputDir = outputDir
  }

  /**
   * Generates formatted reports in Markdown, HTML, or both.
   */
  async generate(findings: SecurityFinding[], options: ReportOptions = {}): Promise<ReportResult> {
    const format = options.format ?? 'both'
    const projectName = options.projectName ?? path.basename(process.cwd())
    const target = options.target ?? 'local project'
    const outDir = options.outputDir ?? this.outputDir
    const result: ReportResult = {}

    const sorted = [...findings].sort((a, b) => 
      (SEVERITY_ORDER[a.severity] ?? 5) - (SEVERITY_ORDER[b.severity] ?? 5)
    )

    await fs.mkdir(outDir, { recursive: true })
    const date = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
    const summary = this.buildSummary(sorted)

    // 1. Markdown Report
    if (format === 'md' || format === 'both') {
      const mdPath = path.join(outDir, 'security-report.md')
      const mdContent = buildSecurityMarkdownReport({ projectName, target, date, findings: sorted, summary })
      await fs.writeFile(mdPath, mdContent, 'utf-8')
      result.mdPath = mdPath
    }

    // 2. HTML Report
    if (format === 'html' || format === 'both') {
      const htmlPath = path.join(outDir, 'security-report.html')
      const htmlContent = buildSecurityHtmlReport({
        projectName,
        target,
        date,
        findings: sorted,
        summary,
        riskLevel: this.getRiskLevel(summary),
        severityBadges: SEVERITY_BADGE_HTML
      })
      await fs.writeFile(htmlPath, htmlContent, 'utf-8')
      result.htmlPath = htmlPath
    }

    return result
  }

  private buildSummary(findings: SecurityFinding[]) {
    return {
      total:    findings.length,
      critical: findings.filter(f => f.severity === 'critical').length,
      high:     findings.filter(f => f.severity === 'high').length,
      medium:   findings.filter(f => f.severity === 'medium').length,
      low:      findings.filter(f => f.severity === 'low').length,
      info:     findings.filter(f => f.severity === 'info').length,
    }
  }

  private getRiskLevel(summary: any) {
    if (summary.critical > 0) return { label: 'CRITICAL RISK', color: '#d73a49' }
    if (summary.high > 0) return { label: 'HIGH RISK', color: '#e36209' }
    if (summary.medium > 0) return { label: 'MEDIUM RISK', color: '#b08800' }
    return { label: 'LOW RISK', color: '#0075ca' }
  }
}
