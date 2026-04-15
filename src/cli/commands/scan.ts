/**
 * scan command — detect malicious code in project source and dependencies
 */

import chalk from 'chalk'
import ora from 'ora'
import * as path from 'path'
import * as fs from 'fs/promises'
import { MalwareScanner, MaliciousFinding, ScanResult } from '../../application/index.js'
import { Logger } from '../../infrastructure/index.js'

type ChalkFn = (s: string) => string

const SEVERITY_COLOR: Record<MaliciousFinding['severity'], ChalkFn> = {
  critical: (s: string) => chalk.bgRed.white.bold(s),
  high:     (s: string) => chalk.red.bold(s),
  medium:   (s: string) => chalk.yellow.bold(s),
  low:      (s: string) => chalk.blue(s),
}

const CATEGORY_ICON: Record<MaliciousFinding['category'], string> = {
  'remote-shell':      '🐚',
  'data-exfiltration': '📡',
  'obfuscation':       '🔒',
  'supply-chain':      '📦',
  'credential-theft':  '🔑',
  'persistence':       '⚓',
  'crypto-mining':     '⛏️ ',
  'typosquatting':     '🎭',
}

const RISK_COLOR: Record<ScanResult['riskLevel'], ChalkFn> = {
  none:     (s: string) => chalk.green(s),
  low:      (s: string) => chalk.blue(s),
  medium:   (s: string) => chalk.yellow(s),
  high:     (s: string) => chalk.red(s),
  critical: (s: string) => chalk.bgRed.white.bold(s),
}

export interface ScanOptions {
  dir?: string
  report?: string | boolean
  noLlm?: boolean
  json?: boolean
}

export async function scanCommand(options: ScanOptions = {}): Promise<void> {
  const scanDir = options.dir ?? './src'
  const projectRoot = process.cwd()
  const uneven_dir = path.join(projectRoot, '.uneven')

  await fs.mkdir(uneven_dir, { recursive: true })

  const spinner = ora('Scanning for malicious code patterns...').start()
  const logger = new Logger(path.join(uneven_dir, 'logs', 'scan.log.md'))

  try {
    const scanner = new MalwareScanner(logger)
    const result = await scanner.scan([scanDir], projectRoot)

    spinner.succeed('Scan complete')

    if (options.json) {
      process.stdout.write(JSON.stringify(result, null, 2) + '\n')
      await logger.flush()
      process.exit(result.findings.length > 0 ? 1 : 0)
    }

    // ── Header ──────────────────────────────────────────────────────────────
    console.log('')
    console.log(chalk.bold('  Uneven Malware Scanner'))
    console.log(chalk.dim(`  ${'─'.repeat(54)}`))
    console.log(chalk.dim(`  Scanned : ${result.filesScanned} source files, ${result.dependenciesScanned} dependencies`))
    console.log(chalk.dim(`  Duration: ${result.durationMs}ms`))
    console.log('')

    if (result.findings.length === 0) {
      console.log(chalk.green('  ✓ No malicious patterns detected'))
      console.log(chalk.dim('  Your project looks clean.\n'))
      return
    }

    // ── Risk banner ─────────────────────────────────────────────────────────
    const riskLabel = result.riskLevel.toUpperCase()
    console.log(RISK_COLOR[result.riskLevel](`  ⚠  RISK LEVEL: ${riskLabel}`))
    console.log('')

    // ── Summary counts ──────────────────────────────────────────────────────
    const countBySeverity = countBySev(result.findings)
    const summaryParts = Object.entries(countBySeverity)
      .filter(([, n]) => n > 0)
      .map(([sev, n]) => SEVERITY_COLOR[sev as MaliciousFinding['severity']](`${n} ${sev}`))

    console.log('  Findings: ' + summaryParts.join(chalk.dim(' · ')))
    console.log('')

    // ── Findings grouped by category ────────────────────────────────────────
    const grouped = groupByCategory(result.findings)

    for (const [category, items] of Object.entries(grouped)) {
      const icon = CATEGORY_ICON[category as MaliciousFinding['category']] ?? '⚠'
      console.log(chalk.bold(`  ${icon}  ${formatCategory(category)} (${items.length})`))

      for (const finding of items) {
        const sev = SEVERITY_COLOR[finding.severity](`[${finding.severity.toUpperCase()}]`)
        const loc = finding.line ? chalk.dim(`:${finding.line}`) : ''
        const verified = finding.llmVerified ? chalk.cyan(' ✦ LLM verified') : ''
        const conf = chalk.dim(`(${(finding.confidence * 100).toFixed(0)}% confidence)`)

        console.log(`    ${sev} ${chalk.underline(finding.file)}${loc} ${conf}${verified}`)
        console.log(`       ${chalk.white(finding.explanation)}`)
        console.log(chalk.dim(`       Snippet: ${finding.snippet.slice(0, 80).replace(/\n/g, ' ')}…`))
        console.log(chalk.yellow(`       Fix: ${finding.remediation}`))
        console.log('')
      }
    }

    // ── Report ───────────────────────────────────────────────────────────────
    if (options.report !== undefined && options.report !== false) {
      const reportDir = path.join(projectRoot, 'uneven-reports', 'malware-scans')
      await fs.mkdir(reportDir, { recursive: true })
      await generateMalwareReport(result, reportDir, scanDir)
    }

    // Exit 1 when critical or high findings exist so CI fails correctly
    const hasBlockers = result.findings.some(
      f => f.severity === 'critical' || f.severity === 'high'
    )
    await logger.flush()
    process.exit(hasBlockers ? 1 : 0)
  } catch (error) {
    spinner.fail(chalk.red('✗ Scan failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    await logger.flush()
    process.exit(1)
  }
}

// ─── Report generator ─────────────────────────────────────────────────────────

async function generateMalwareReport(
  result: ScanResult,
  outputDir: string,
  target: string
): Promise<void> {
  const projectName = path.basename(process.cwd())
  const date = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'

  // Convert to SecurityFinding format for SecurityReporter reuse
  const { SecurityReporter } = await import('../../application/index.js')
  const reporter = new SecurityReporter(outputDir)

  const secFindings = result.findings.map(f => ({
    severity: f.severity,
    type: `${formatCategory(f.category)} — ${f.category}`,
    file: f.file,
    line: f.line,
    message: f.explanation,
    recommendation: f.remediation,
    cvss: severityToCvss(f.severity),
  }))

  const reportResult = await reporter.generate(secFindings, {
    format: 'both',
    projectName: `${projectName} — Malware Scan`,
    target,
  })

  if (reportResult.mdPath)   console.log(chalk.cyan(`  📄 Markdown : ${reportResult.mdPath}`))
  if (reportResult.htmlPath) console.log(chalk.cyan(`  🌐 HTML     : ${reportResult.htmlPath}`))
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function countBySev(findings: MaliciousFinding[]) {
  return {
    critical: findings.filter(f => f.severity === 'critical').length,
    high:     findings.filter(f => f.severity === 'high').length,
    medium:   findings.filter(f => f.severity === 'medium').length,
    low:      findings.filter(f => f.severity === 'low').length,
  }
}

function groupByCategory(
  findings: MaliciousFinding[]
): Record<string, MaliciousFinding[]> {
  const groups: Record<string, MaliciousFinding[]> = {}
  for (const f of findings) {
    if (!groups[f.category]) groups[f.category] = []
    groups[f.category].push(f)
  }
  return groups
}

function formatCategory(cat: string): string {
  return cat
    .split('-')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function severityToCvss(severity: MaliciousFinding['severity']): number {
  return { critical: 9.5, high: 7.5, medium: 5.0, low: 2.5 }[severity]
}
