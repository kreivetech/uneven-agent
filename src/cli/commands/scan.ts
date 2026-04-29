/**
 * scan command — detect malicious code in project source and dependencies
 */

import chalk from 'chalk'
import ora from 'ora'
import * as path from 'path'
import * as fs from 'fs/promises'
import {
  MalwareScanner, MaliciousFinding, ScanResult,
  DepAuditor, DepVulnerability, DepAuditResult,
  countVulnsBySeverity, getVulnTitle,
} from '../../application/index.js'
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
  info:     (s: string) => chalk.gray(s),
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
  const { findProjectRoot } = await import('../../infrastructure/index.js')
  const projectRoot = await findProjectRoot()
  const scanDir = options.dir ?? './src'
  const uneven_dir = path.join(projectRoot, '.uneven')

  await fs.mkdir(uneven_dir, { recursive: true })

  const spinner = ora('Scanning for malicious code patterns...').start()
  const logger = new Logger(path.join(uneven_dir, 'logs', 'scan.log.md'))

  try {
    const scanner   = new MalwareScanner(logger)
    const depAuditor = new DepAuditor(projectRoot)

    const [result, auditResult] = await Promise.all([
      scanner.scan([scanDir], projectRoot),
      depAuditor.audit(),
    ])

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
        const conf = chalk.dim(`(${((finding.confidence ?? 0) * 100).toFixed(0)}% confidence)`)

        console.log(`    ${sev} ${chalk.underline(finding.file)}${loc} ${conf}${verified}`)
        console.log(`       ${chalk.white(finding.message)}`)
        console.log(chalk.dim(`       Snippet: ${finding.snippet.slice(0, 80).replace(/\n/g, ' ')}…`))
        console.log(chalk.yellow(`       Fix: ${finding.recommendation}`))
        console.log('')
      }
    }

    // ── Dependency CVE check ─────────────────────────────────────────────────
    printDepAudit(auditResult)

    // ── Report ───────────────────────────────────────────────────────────────
    if (options.report !== undefined && options.report !== false) {
      const reportDir = path.join(projectRoot, 'uneven-reports', 'malware-scans')
      await fs.mkdir(reportDir, { recursive: true })
      await generateMalwareReport(result, reportDir, scanDir, projectRoot)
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

// ─── Dep audit display ────────────────────────────────────────────────────────

const VULN_SEV_COLOR: Record<string, ChalkFn> = {
  critical: (s: string) => chalk.bgRed.white.bold(s),
  high:     (s: string) => chalk.red.bold(s),
  moderate: (s: string) => chalk.yellow.bold(s),
  low:      (s: string) => chalk.blue(s),
  info:     (s: string) => chalk.dim(s),
}

function printDepAudit(result: DepAuditResult): void {
  console.log(chalk.dim(`  ${'─'.repeat(54)}`))
  console.log(chalk.bold('  Dependency Vulnerabilities'))
  console.log('')

  if (result.skipped) {
    const reason = result.error
      ? chalk.dim(`  ⊘ Dependency audit skipped (${result.error.slice(0, 60)})`)
      : chalk.dim('  ⊘ Dependency audit skipped (no package.json found)')
    console.log(reason)
    console.log('')
    return
  }

  const { vulnerabilities: vulns } = result
  if (vulns.length === 0) {
    console.log(chalk.green('  ✓ No known vulnerabilities found'))
    console.log(chalk.dim('  Run npm audit anytime to re-check.\n'))
    return
  }

  const counts = countVulnsBySeverity(vulns)
  const severities: Array<keyof typeof counts> = ['critical', 'high', 'moderate', 'low', 'info']
  const summaryParts = severities
    .filter(s => counts[s] > 0)
    .map(s => (VULN_SEV_COLOR[s] ?? chalk.white)(`${counts[s]} ${s}`))
  console.log('  ' + summaryParts.join(chalk.dim(' · ')))
  console.log('')

  // Show direct vulnerabilities in detail — those are the actionable ones
  const direct = vulns.filter(v => v.isDirect)
  if (direct.length > 0) {
    for (const vuln of direct) {
      const sev = (VULN_SEV_COLOR[vuln.severity] ?? chalk.white)(`[${vuln.severity.toUpperCase()}]`)
      const title = getVulnTitle(vuln)
      const fix = vuln.fixAvailable === false
        ? chalk.dim('no fix available')
        : typeof vuln.fixAvailable === 'object'
          ? chalk.green(`fix: npm install ${vuln.fixAvailable.name}@${vuln.fixAvailable.version}`)
          : chalk.green('fix: npm audit fix')
      console.log(`    ${sev} ${chalk.underline(vuln.name)} ${chalk.dim(vuln.range)}`)
      console.log(`       ${chalk.white(title)}`)
      console.log(`       ${fix}`)
      console.log('')
    }
  }

  const transitive = vulns.length - direct.length
  if (transitive > 0) {
    console.log(chalk.dim(`  + ${transitive} indirect vulnerabilit${transitive !== 1 ? 'ies' : 'y'} — run npm audit for full list`))
    console.log('')
  }

  console.log(chalk.dim('  Run') + ' ' + chalk.cyan('npm audit fix') + chalk.dim(' to apply automatic patches.'))
  console.log('')
}

// ─── Report generator ─────────────────────────────────────────────────────────

async function generateMalwareReport(
  result: ScanResult,
  outputDir: string,
  target: string,
  projectRoot: string
): Promise<void> {
  const projectName = path.basename(projectRoot)
  const date = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'

  // Convert to SecurityFinding format for SecurityReporter reuse
  const { SecurityReporter } = await import('../../application/index.js')
  const reporter = new SecurityReporter(outputDir)

  const secFindings = result.findings.map(f => ({
    severity: f.severity,
    type: `${formatCategory(f.category)} — ${f.category}`,
    file: f.file,
    line: f.line,
    message: f.message,
    recommendation: f.recommendation,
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
