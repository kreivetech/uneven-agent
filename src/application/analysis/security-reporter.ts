/**
 * Security Reporter — generates HTML and Markdown reports from SecurityFinding[]
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import { SecurityFinding } from './security-analyzer.js'

export type ReportFormat = 'md' | 'html' | 'both'

export interface ReportOptions {
  format?: ReportFormat
  outputDir?: string
  projectName?: string
  target?: string
}

export interface ReportResult {
  mdPath?: string
  htmlPath?: string
}

const SEVERITY_ORDER: Record<SecurityFinding['severity'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
}

const SEVERITY_BADGE_HTML: Record<SecurityFinding['severity'], string> = {
  critical: '<span style="background:#d73a49;color:#fff;padding:2px 8px;border-radius:3px;font-weight:bold;font-size:12px;">CRITICAL</span>',
  high:     '<span style="background:#e36209;color:#fff;padding:2px 8px;border-radius:3px;font-weight:bold;font-size:12px;">HIGH</span>',
  medium:   '<span style="background:#b08800;color:#fff;padding:2px 8px;border-radius:3px;font-weight:bold;font-size:12px;">MEDIUM</span>',
  low:      '<span style="background:#0075ca;color:#fff;padding:2px 8px;border-radius:3px;font-weight:bold;font-size:12px;">LOW</span>',
  info:     '<span style="background:#6f42c1;color:#fff;padding:2px 8px;border-radius:3px;font-weight:bold;font-size:12px;">INFO</span>',
}

const SEVERITY_EMOJI: Record<SecurityFinding['severity'], string> = {
  critical: '🔴',
  high:     '🟠',
  medium:   '🟡',
  low:      '🔵',
  info:     '⚪',
}

export class SecurityReporter {
  private outputDir: string

  constructor(outputDir: string = '.uneven') {
    this.outputDir = outputDir
  }

  async generate(
    findings: SecurityFinding[],
    options: ReportOptions = {}
  ): Promise<ReportResult> {
    const format = options.format ?? 'both'
    const projectName = options.projectName ?? path.basename(process.cwd())
    const target = options.target ?? 'local project'
    const outDir = options.outputDir ?? this.outputDir
    const result: ReportResult = {}

    const sorted = [...findings].sort(
      (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
    )

    await fs.mkdir(outDir, { recursive: true })

    if (format === 'md' || format === 'both') {
      const mdContent = this.buildMarkdown(sorted, projectName, target)
      const mdPath = path.join(outDir, 'security-report.md')
      await fs.writeFile(mdPath, mdContent, 'utf-8')
      result.mdPath = mdPath
    }

    if (format === 'html' || format === 'both') {
      const htmlContent = this.buildHtml(sorted, projectName, target)
      const htmlPath = path.join(outDir, 'security-report.html')
      await fs.writeFile(htmlPath, htmlContent, 'utf-8')
      result.htmlPath = htmlPath
    }

    return result
  }

  // ---------------------------------------------------------------------------
  // Markdown
  // ---------------------------------------------------------------------------

  private buildMarkdown(
    findings: SecurityFinding[],
    projectName: string,
    target: string
  ): string {
    const date = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
    const summary = this.buildSummary(findings)

    const lines: string[] = [
      `# Security Report — ${projectName}`,
      '',
      `**Generated:** ${date}  `,
      `**Target:** ${target}  `,
      `**Tool:** Uneven Security Analyzer  `,
      '',
      '---',
      '',
      '## Executive Summary',
      '',
      `| Severity | Count |`,
      `|----------|-------|`,
      `| 🔴 Critical | ${summary.critical} |`,
      `| 🟠 High     | ${summary.high} |`,
      `| 🟡 Medium   | ${summary.medium} |`,
      `| 🔵 Low      | ${summary.low} |`,
      `| ⚪ Info     | ${summary.info} |`,
      `| **Total**   | **${summary.total}** |`,
      '',
    ]

    if (summary.total === 0) {
      lines.push('> ✅ No security issues found.')
      return lines.join('\n')
    }

    // Risk rating
    const riskLevel =
      summary.critical > 0
        ? '🔴 **CRITICAL RISK** — Immediate action required'
        : summary.high > 0
        ? '🟠 **HIGH RISK** — Action required before deployment'
        : summary.medium > 0
        ? '🟡 **MEDIUM RISK** — Plan remediation within sprint'
        : '🔵 **LOW RISK** — Review at next opportunity'

    lines.push(`**Overall Risk:** ${riskLevel}`, '', '---', '', '## Findings', '')

    // Group by severity
    const groups: Array<SecurityFinding['severity']> = ['critical', 'high', 'medium', 'low', 'info']
    for (const sev of groups) {
      const group = findings.filter(f => f.severity === sev)
      if (group.length === 0) continue

      lines.push(`### ${SEVERITY_EMOJI[sev]} ${sev.charAt(0).toUpperCase() + sev.slice(1)} (${group.length})`, '')

      group.forEach((f, i) => {
        lines.push(
          `#### ${i + 1}. ${f.type}`,
          '',
          `**Message:** ${f.message}  `,
          f.file ? `**File:** \`${f.file}\`${f.line ? `:${f.line}` : ''}  ` : '',
          f.cvss != null ? `**CVSS:** ${f.cvss.toFixed(1)}  ` : '',
          `**Remediation:** ${f.recommendation}`,
          ''
        )
      })
    }

    lines.push('---', '', '## Remediation Plan', '')
    lines.push(
      'Prioritize fixes in the following order:',
      '',
      ...findings
        .filter(f => f.severity === 'critical' || f.severity === 'high')
        .map((f, i) => `${i + 1}. **[${f.severity.toUpperCase()}]** ${f.type} — ${f.recommendation}`),
      ''
    )

    lines.push(
      '---',
      '',
      '*Generated by [Uneven](https://github.com/kreivesler/uneven)*',
      ''
    )

    return lines.filter(l => l !== null && l !== undefined).join('\n')
  }

  // ---------------------------------------------------------------------------
  // HTML
  // ---------------------------------------------------------------------------

  private buildHtml(
    findings: SecurityFinding[],
    projectName: string,
    target: string
  ): string {
    const date = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
    const summary = this.buildSummary(findings)

    const riskLevel =
      summary.critical > 0
        ? { label: 'CRITICAL RISK', color: '#d73a49' }
        : summary.high > 0
        ? { label: 'HIGH RISK', color: '#e36209' }
        : summary.medium > 0
        ? { label: 'MEDIUM RISK', color: '#b08800' }
        : { label: 'LOW RISK', color: '#0075ca' }

    const findingRows = findings.map((f, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>${SEVERITY_BADGE_HTML[f.severity]}</td>
        <td>${this.esc(f.type)}</td>
        <td>${this.esc(f.message)}</td>
        <td>${f.file ? `<code>${this.esc(f.file)}${f.line ? `:${this.esc(String(f.line))}` : ''}</code>` : '—'}</td>
        <td>${f.cvss != null ? f.cvss.toFixed(1) : '—'}</td>
        <td>${this.esc(f.recommendation)}</td>
      </tr>`).join('\n')

    const remediationItems = findings
      .filter(f => f.severity === 'critical' || f.severity === 'high')
      .map((f, i) => `
        <li>
          ${SEVERITY_BADGE_HTML[f.severity]}
          <strong>${this.esc(f.type)}</strong> — ${this.esc(f.recommendation)}
        </li>`)
      .join('\n')

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Security Report — ${this.esc(projectName)}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 14px; color: #24292e; background: #f6f8fa; }
    .container { max-width: 1100px; margin: 0 auto; padding: 32px 16px; }
    header { background: #24292e; color: #fff; padding: 24px 32px; border-radius: 8px; margin-bottom: 24px; }
    header h1 { font-size: 22px; font-weight: 700; }
    header p { color: #8b949e; margin-top: 4px; font-size: 13px; }
    .risk-banner { display: inline-block; margin-top: 12px; padding: 4px 14px; border-radius: 4px; font-weight: 700; font-size: 13px; color: #fff; background: ${riskLevel.color}; }
    .summary-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; margin-bottom: 24px; }
    .summary-card { background: #fff; border: 1px solid #e1e4e8; border-radius: 8px; padding: 16px; text-align: center; }
    .summary-card .count { font-size: 32px; font-weight: 700; }
    .summary-card .label { font-size: 12px; color: #6a737d; margin-top: 4px; }
    .summary-card.critical .count { color: #d73a49; }
    .summary-card.high .count { color: #e36209; }
    .summary-card.medium .count { color: #b08800; }
    .summary-card.low .count { color: #0075ca; }
    .summary-card.info .count { color: #6f42c1; }
    section { background: #fff; border: 1px solid #e1e4e8; border-radius: 8px; padding: 24px; margin-bottom: 20px; }
    section h2 { font-size: 18px; font-weight: 600; margin-bottom: 16px; padding-bottom: 8px; border-bottom: 1px solid #e1e4e8; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: left; padding: 8px 12px; background: #f6f8fa; border: 1px solid #e1e4e8; font-weight: 600; }
    td { padding: 8px 12px; border: 1px solid #e1e4e8; vertical-align: top; }
    tr:nth-child(even) td { background: #fafbfc; }
    code { font-family: 'SFMono-Regular', Consolas, monospace; font-size: 12px; background: #f6f8fa; padding: 2px 4px; border-radius: 3px; border: 1px solid #e1e4e8; }
    ol { padding-left: 20px; }
    ol li { margin: 8px 0; }
    .empty { text-align: center; color: #28a745; padding: 24px; font-size: 16px; }
    footer { text-align: center; color: #6a737d; font-size: 12px; margin-top: 24px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>Security Report — ${this.esc(projectName)}</h1>
      <p>Target: ${this.esc(target)} &nbsp;·&nbsp; Generated: ${date} &nbsp;·&nbsp; Tool: Uneven Security Analyzer</p>
      <div class="risk-banner">${riskLevel.label}</div>
    </header>

    <div class="summary-grid">
      <div class="summary-card critical">
        <div class="count">${summary.critical}</div>
        <div class="label">Critical</div>
      </div>
      <div class="summary-card high">
        <div class="count">${summary.high}</div>
        <div class="label">High</div>
      </div>
      <div class="summary-card medium">
        <div class="count">${summary.medium}</div>
        <div class="label">Medium</div>
      </div>
      <div class="summary-card low">
        <div class="count">${summary.low}</div>
        <div class="label">Low</div>
      </div>
      <div class="summary-card info">
        <div class="count">${summary.info}</div>
        <div class="label">Info</div>
      </div>
    </div>

    <section>
      <h2>Findings</h2>
      ${findings.length === 0
        ? '<div class="empty">✅ No security issues found.</div>'
        : `<table>
        <thead>
          <tr>
            <th>#</th>
            <th>Severity</th>
            <th>Type</th>
            <th>Description</th>
            <th>Location</th>
            <th>CVSS</th>
            <th>Remediation</th>
          </tr>
        </thead>
        <tbody>
          ${findingRows}
        </tbody>
      </table>`}
    </section>

    ${remediationItems
      ? `<section>
      <h2>Remediation Plan</h2>
      <p style="margin-bottom:12px;color:#6a737d;">Address critical and high severity issues before deployment:</p>
      <ol>${remediationItems}</ol>
    </section>`
      : ''}

    <footer>Generated by <strong>Uneven</strong> — Autonomous Local Development Agent</footer>
  </div>
</body>
</html>`
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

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

  private esc(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }
}
