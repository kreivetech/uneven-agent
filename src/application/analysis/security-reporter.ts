import * as fs from 'fs/promises'
import * as path from 'path'
import { SecurityFinding, ReportOptions, ReportResult, QueryResult } from '../../interfaces/index.js'
import { DashboardGenerator, DashboardComponent } from './dashboard-generator.js'
import { 
  buildSecurityMarkdownReport, 
  SEVERITY_ORDER 
} from '../../utils/security-helpers.js'

/**
 * SecurityReporter — generates HTML and Markdown reports from SecurityFinding[].
 * Now integrated with the modular Dashboard Engine for premium visualizations.
 */
export class SecurityReporter {
  private outputDir: string
  private dashboard: DashboardGenerator

  constructor(outputDir: string = '.uneven') {
    this.outputDir = outputDir
    this.dashboard = new DashboardGenerator()
  }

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

    // 1. Markdown Report (Legacy compatibility but clean)
    if (format === 'md' || format === 'both') {
      const mdPath = path.join(outDir, 'security-report.md')
      const mdContent = buildSecurityMarkdownReport({ projectName, target, date, findings: sorted, summary })
      await fs.writeFile(mdPath, mdContent, 'utf-8')
      result.mdPath = mdPath
    }

    // 2. HTML Report (New Premium Modular Dashboard)
    if (format === 'html' || format === 'both') {
      const htmlPath = path.join(outDir, 'security-report.html')
      
      // Aggregates for charts
      const severityData = Object.entries(summary)
        .filter(([k]) => k !== 'total')
        .map(([label, count]) => ({ label: label.toUpperCase(), count }))

      const typeCounts: Record<string, number> = {}
      findings.forEach(f => { typeCounts[f.type] = (typeCounts[f.type] || 0) + 1 })
      const typeData = Object.entries(typeCounts).map(([label, count]) => ({ label, count }))

      const queryResult: QueryResult = {
        columns: ['severity', 'type', 'file', 'message'],
        rows: sorted.map(f => ({
          severity: f.severity.toUpperCase(),
          type: f.type,
          file: `${f.file || 'N/A'}:${f.line || 0}`,
          message: f.message
        })),
        rowCount: sorted.length,
        durationMs: 0,
        metadata: {
          sql: '-- Security findings analysis --',
          explanation: `Analysis identified ${findings.length} total vulnerabilities. Primary risks: ${summary.critical} critical, ${summary.high} high.`,
          visualSuggestions: {
            title: `Security Audit: ${projectName}`,
            explanation: `Analysis identified ${findings.length} total vulnerabilities. Risk level: ${this.getRiskLevel(summary).label}`
          }
        }
      }

      // Design the specialized Security Layout with AGGREGATED charts
      const layout: DashboardComponent[] = [
        { type: 'explanation', config: { title: 'Executive Summary' } },
        { type: 'kpi-grid', config: { title: 'Risk Indicators' } },
        { 
          type: 'chart', 
          config: { 
            chartType: 'donut', 
            title: 'Severity Distribution', 
            subtitle: 'Risk proportion by impact level',
            // Pass aggregated data directly if we had a way, or use a trick:
            // For now, the generator expects QueryResult rows. 
            // We'll use a specific "Aggregated Data" result for charts.
          } 
        }
      ]

      // Wait, let's keep it simple: the generator should handle simple counts if asked, 
      // but for now I'll just make sure the security dashboard uses a dedicated aggregate result.
      
      const chartResult: QueryResult = {
        columns: ['label', 'count'],
        rows: severityData,
        rowCount: severityData.length,
        durationMs: 0,
        metadata: queryResult.metadata
      }

      await this.dashboard.generate(queryResult, {
        outputDir: outDir,
        fileName: 'security-report.html',
        title: `Security Audit - ${projectName}`,
        layout: [
          { type: 'explanation', config: { title: 'Executive Summary' } },
          { type: 'kpi-grid', config: { title: 'Risk Indicators' } },
          { 
            type: 'chart', 
            data: chartResult,
            config: { 
              chartType: 'donut', 
              title: 'Severity Distribution', 
              subtitle: 'Risk proportion by impact level',
              labelCol: 'label',
              valueCols: ['count'],
              colors: ['#ef4444', '#f59e0b', '#3b82f6', '#94a3b8']
            } 
          },
          { 
            type: 'chart', 
            data: {
              columns: ['label', 'count'],
              rows: typeData,
              rowCount: typeData.length,
              durationMs: 0,
              metadata: queryResult.metadata
            },
            config: { 
              chartType: 'bar', 
              title: 'Threat Categories', 
              subtitle: 'Top vulnerability types detected',
              labelCol: 'label',
              valueCols: ['count'],
              colors: ['#6366f1']
            } 
          },
          { type: 'table', config: { title: 'Vulnerability Registry', subtitle: 'Detailed finding list' } }
        ]
      })
      
      result.htmlPath = htmlPath
    }

    return result
  }

  private severityToScore(sev: string): number {
    switch (sev) {
      case 'critical': return 100
      case 'high': return 75
      case 'medium': return 50
      case 'low': return 25
      default: return 10
    }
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
    if (summary.critical > 0) return { label: 'CRITICAL RISK', color: '#ef4444' }
    if (summary.high > 0) return { label: 'HIGH RISK', color: '#f59e0b' }
    if (summary.medium > 0) return { label: 'MEDIUM RISK', color: '#3b82f6' }
    return { label: 'LOW RISK', color: '#10b981' }
  }
}
