/**
 * CI command — headless, non-interactive pipeline for CI/CD environments.
 *
 * Runs: typecheck → security scan → tests → (optional) report
 * Exits with code 1 on any failure so CI pipelines gate correctly.
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import { execSync } from 'child_process'
import { Timoro } from '../../index.js'
import { loadConfig } from '../../core/config-loader.js'
import { SecurityReporter } from '../../core/security-reporter.js'
import { TestRunner } from '../../core/test-runner.js'
import { Logger } from '../../core/logger/index.js'
import { acquireLock } from '../../core/process-lock.js'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CiOptions {
  /** Skip security scan (default: run scan) */
  skipSecurity?: boolean
  /** Skip test run (default: run tests) */
  skipTests?: boolean
  /** Fail pipeline on medium+ security findings (default: fail only on critical/high) */
  strictSecurity?: boolean
  /** Directory to scan for security findings */
  dir?: string
  /** Write JSON summary to this path */
  output?: string
  /** Emit GitHub Actions step summaries */
  github?: boolean
}

interface StepResult {
  name: string
  passed: boolean
  skipped: boolean
  duration: number
  detail: string
}

interface CiSummary {
  passed: boolean
  steps: StepResult[]
  timestamp: string
  durationMs: number
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function log(msg: string) {
  // Plain stdout — no chalk in CI (colours can corrupt log artifacts)
  process.stdout.write(msg + '\n')
}

function header(title: string) {
  log('')
  log('='.repeat(60))
  log(`  ${title}`)
  log('='.repeat(60))
}

function step(icon: string, name: string, detail: string) {
  log(`${icon}  ${name}: ${detail}`)
}

function ms(n: number) {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${n}ms`
}

// ─── Command ─────────────────────────────────────────────────────────────────

export async function ciCommand(options: CiOptions = {}): Promise<void> {
  const { requirePro } = await import('../../core/license/gate.js')
  await requirePro()

  const releaseLock = await acquireLock('ci')
  const startedAt = Date.now()
  const projectName = path.basename(process.cwd())
  const scanDir = options.dir ?? './src'
  const timoro_dir = path.join(process.cwd(), '.timoro')

  await fs.mkdir(timoro_dir, { recursive: true })

  const logger = new Logger(path.join(timoro_dir, 'ci.log.md'))
  const steps: StepResult[] = []
  let overallPassed = true

  header(`Timoro CI — ${projectName}`)
  log(`  Timestamp : ${new Date().toISOString()}`)
  log(`  Directory : ${process.cwd()}`)
  log(`  Scan dir  : ${scanDir}`)
  log('')

  // ── Step 1: TypeScript typecheck ─────────────────────────────────────────
  {
    const t0 = Date.now()
    const name = 'TypeScript typecheck'

    let passed = true
    let detail = ''
    let skipped = false

    const hasTsConfig = await fileExists(path.join(process.cwd(), 'tsconfig.json'))
    if (!hasTsConfig) {
      skipped = true
      detail = 'no tsconfig.json found — skipped'
    } else {
      try {
        execSync('npx tsc --noEmit 2>&1', { stdio: 'pipe', cwd: process.cwd() })
        detail = 'no type errors'
      } catch (err: any) {
        passed = false
        const out: string = err.stdout?.toString() ?? ''
        const errorCount = (out.match(/error TS/g) ?? []).length
        detail = `${errorCount} type error(s) found`
        overallPassed = false
        log('\n--- TypeScript output ---')
        log(out.slice(0, 2000))
        log('---')
      }
    }

    const duration = Date.now() - t0
    steps.push({ name, passed, skipped, duration, detail })
    step(skipped ? '⊙' : passed ? '✓' : '✗', name, detail + `  (${ms(duration)})`)
  }

  // ── Step 2: Security scan ────────────────────────────────────────────────
  {
    const t0 = Date.now()
    const name = 'Security scan'
    let passed = true
    let detail = ''

    if (options.skipSecurity) {
      steps.push({ name, passed: true, skipped: true, duration: 0, detail: 'skipped via --skip-security' })
      step('⊙', name, 'skipped')
    } else {
      try {
        const config = await loadConfig()
        config.knowledge = { ...config.knowledge, dirs: [scanDir] }
        config.pentester = {
          enabled: true,
          mode: 'static',
          static: { owasp: true, secrets: true, dependencies: true, injections: true, headers: true },
        }
        config.log = { path: path.join(timoro_dir, 'ci.log.md') }

        const timoro = new Timoro(config)
        await timoro.init()

        const findings: any[] = []
        timoro.on('pentest-finding', (event: any) => findings.push(event.data))
        await timoro.pentest()

        // Generate machine-readable report
        const reporter = new SecurityReporter(timoro_dir)
        await reporter.generate(findings, {
          format: 'both',
          projectName,
          target: scanDir,
        })

        const critical = findings.filter(f => f.severity === 'critical').length
        const high     = findings.filter(f => f.severity === 'high').length
        const medium   = findings.filter(f => f.severity === 'medium').length

        detail = `${findings.length} findings (${critical} critical, ${high} high, ${medium} medium)`

        // Determine pass/fail threshold
        const failOn = options.strictSecurity
          ? critical + high + medium > 0
          : critical + high > 0

        if (failOn) {
          passed = false
          overallPassed = false
        }

        const duration = Date.now() - t0
        steps.push({ name, passed, skipped: false, duration, detail })
        step(passed ? '✓' : '✗', name, detail + `  (${ms(duration)})`)

        if (options.github) {
          emitGitHubSummaryLine(
            passed ? ':white_check_mark:' : ':x:',
            name,
            detail
          )
        }
      } catch (err: any) {
        const duration = Date.now() - t0
        detail = `scan failed: ${err?.message ?? String(err)}`
        steps.push({ name, passed: false, skipped: false, duration, detail })
        step('✗', name, detail)
        overallPassed = false
      }
    }
  }

  // ── Step 3: Tests ────────────────────────────────────────────────────────
  {
    const t0 = Date.now()
    const name = 'Test suite'

    if (options.skipTests) {
      steps.push({ name, passed: true, skipped: true, duration: 0, detail: 'skipped via --skip-tests' })
      step('⊙', name, 'skipped')
    } else {
      const runner = new TestRunner(logger, process.cwd())
      const detected = runner.detect()

      if (detected.framework === 'unknown') {
        const duration = Date.now() - t0
        const detail = 'no test framework detected — skipped'
        steps.push({ name, passed: true, skipped: true, duration, detail })
        step('⊙', name, detail)
      } else {
        log(`\n  Framework : ${detected.framework}`)
        log(`  Command   : ${detected.command}\n`)

        const result = await runner.run({ timeoutMs: 180_000, env: { CI: 'true' } })
        const duration = Date.now() - t0

        const detail = result.framework === 'unknown'
          ? 'no framework'
          : `${result.passing}/${result.total} passed, ${result.failing} failed, ${result.skipped} skipped`

        if (!result.passed) {
          overallPassed = false
          if (result.failedTests.length > 0) {
            log('\n--- Failed tests ---')
            for (const t of result.failedTests.slice(0, 20)) {
              log(`  ✗ ${t}`)
            }
            log('---')
          }
        }

        steps.push({ name, passed: result.passed, skipped: false, duration, detail })
        step(result.passed ? '✓' : '✗', name, detail + `  (${ms(duration)})`)

        if (options.github) {
          emitGitHubSummaryLine(
            result.passed ? ':white_check_mark:' : ':x:',
            name,
            detail
          )
        }
      }
    }
  }

  // ── Summary ──────────────────────────────────────────────────────────────
  const totalDuration = Date.now() - startedAt
  const summary: CiSummary = {
    passed: overallPassed,
    steps,
    timestamp: new Date().toISOString(),
    durationMs: totalDuration,
  }

  header(`Summary  (${ms(totalDuration)})`)
  for (const s of steps) {
    const icon = s.skipped ? '⊙' : s.passed ? '✓' : '✗'
    log(`  ${icon}  ${s.name.padEnd(28)} ${s.detail}`)
  }
  log('')
  log(overallPassed
    ? '  RESULT: PASSED'
    : '  RESULT: FAILED'
  )
  log('')

  // Write JSON output
  const jsonPath = options.output ?? path.join(timoro_dir, 'ci-summary.json')
  await fs.writeFile(jsonPath, JSON.stringify(summary, null, 2), 'utf-8')
  log(`  Report: ${jsonPath}`)

  // GitHub Actions step summary
  if (options.github && process.env.GITHUB_STEP_SUMMARY) {
    await writeGitHubStepSummary(summary, projectName, totalDuration)
  }

  logger.info(`CI pipeline ${overallPassed ? 'passed' : 'FAILED'} in ${ms(totalDuration)}`)

  releaseLock()
  process.exit(overallPassed ? 0 : 1)
}

// ─── GitHub Actions helpers ───────────────────────────────────────────────────

function emitGitHubSummaryLine(icon: string, name: string, detail: string) {
  // Append to step summary via env var (will be written at end)
  process.env.__TIMORO_GH_LINES =
    (process.env.__TIMORO_GH_LINES ?? '') + `| ${icon} | ${name} | ${detail} |\n`
}

async function writeGitHubStepSummary(
  summary: CiSummary,
  projectName: string,
  duration: number
) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY
  if (!summaryPath) return

  const statusIcon = summary.passed ? '✅' : '❌'
  const rows = summary.steps.map(s => {
    const icon = s.skipped ? '⊙' : s.passed ? '✅' : '❌'
    return `| ${icon} | ${s.name} | ${s.detail} | ${ms(s.duration)} |`
  }).join('\n')

  const content = `## ${statusIcon} Timoro CI — ${projectName}

**Result:** ${summary.passed ? 'PASSED' : 'FAILED'}
**Duration:** ${ms(duration)}
**Timestamp:** ${summary.timestamp}

| Status | Step | Detail | Duration |
|--------|------|--------|----------|
${rows}
`

  await fs.appendFile(summaryPath, content, 'utf-8')
}

// ─── Utils ────────────────────────────────────────────────────────────────────

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}
