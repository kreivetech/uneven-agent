import * as fs from 'fs/promises'
import * as path from 'path'
import { execSync } from 'child_process'
import { Uneven } from '../../index.js'
import { loadConfig, findProjectRoot, Logger, acquireLock } from '../../infrastructure/index.js'
import { SecurityReporter, TestRunner } from '../../application/index.js'
import { handleCommandError } from '../errors.js'
import type { SecurityFinding } from '../../interfaces/index.js'

export interface CiOptions {
  skipSecurity?: boolean
  skipTests?: boolean
  strictSecurity?: boolean
  dir?: string
  output?: string
  github?: boolean
  failFast?: boolean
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

function log(msg: string) {
  // plain stdout — no chalk in CI (colours corrupt log artifacts)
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

export async function ciCommand(options: CiOptions = {}): Promise<void> {
  try {
    process.env.FORCE_COLOR = '0'
    process.env.CHALK_LEVEL = '0'

    const { license } = await import('../../infrastructure/index.js')
    const root = await findProjectRoot()

    const releaseLock = await acquireLock('ci', root)
    const startedAt = Date.now()
    const projectName = path.basename(root)
    const scanDir = options.dir ?? './src'
    const unevenDir = path.join(root, '.uneven')
    const failFast = options.failFast ?? true

    await fs.mkdir(unevenDir, { recursive: true })

    const logger = new Logger(path.join(unevenDir, 'ci.log.md'))
    await license.requirePro()
    const steps: StepResult[] = []
    let overallPassed = true

    header(`Uneven CI — ${projectName}`)
    log(`  Timestamp : ${new Date().toISOString()}`)
    log(`  Directory : ${root}`)
    log(`  Scan dir  : ${scanDir}`)
    log('')

    {
      const t0 = Date.now()
      const name = 'TypeScript typecheck'
      let passed = true
      let detail = ''
      let skipped = false

      const hasTsConfig = await fileExists(path.join(root, 'tsconfig.json'))
      if (!hasTsConfig) {
        skipped = true
        detail = 'no tsconfig.json found — skipped'
      } else {
        try {
          execSync('npx tsc --noEmit 2>&1', { stdio: 'pipe', cwd: root })
          detail = 'no type errors'
        } catch (err: unknown) {
          passed = false
          const out = (err as { stdout?: Buffer }).stdout?.toString() ?? ''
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

      if (!passed && failFast) {
        log('\n  [FAIL-FAST] Aborting pipeline due to type errors.')
        await finishCi(false, steps, startedAt, unevenDir, options, projectName, releaseLock, logger)
        return
      }
    }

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
          const config = await loadConfig(undefined, 'ci', root)
          config.knowledge = { ...config.knowledge, dirs: [scanDir] }
          config.pentester = {
            enabled: true,
            mode: 'static',
            static: { owasp: true, secrets: true, dependencies: true, injections: true, headers: true },
          }
          config.log = { path: path.join(unevenDir, 'ci.log.md') }

          const uneven = new Uneven(config, root)
          await uneven.init()

          const findings: SecurityFinding[] = []
          uneven.on('pentest-finding', (event: { data: SecurityFinding }) => findings.push(event.data))
          await uneven.pentest()

          const reporter = new SecurityReporter(unevenDir)
          await reporter.generate(findings, { format: 'both', projectName, target: scanDir })

          const critical = findings.filter(f => f.severity === 'critical').length
          const high     = findings.filter(f => f.severity === 'high').length
          const medium   = findings.filter(f => f.severity === 'medium').length

          detail = `${findings.length} findings (${critical} critical, ${high} high, ${medium} medium)`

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
            emitGitHubSummaryLine(passed ? ':white_check_mark:' : ':x:', name, detail)
          }

          if (!passed && failFast) {
            log('\n  [FAIL-FAST] Aborting pipeline due to security findings.')
            await finishCi(false, steps, startedAt, unevenDir, options, projectName, releaseLock, logger)
            return
          }
        } catch (err: unknown) {
          const duration = Date.now() - t0
          detail = `scan failed`
          steps.push({ name, passed: false, skipped: false, duration, detail })
          step('✗', name, detail)
          handleCommandError(err, 'Security scan failed')

          if (failFast) {
            await finishCi(false, steps, startedAt, unevenDir, options, projectName, releaseLock, logger)
            return
          }
          overallPassed = false
        }
      }
    }

    {
      const t0 = Date.now()
      const name = 'Test suite'

      if (options.skipTests) {
        steps.push({ name, passed: true, skipped: true, duration: 0, detail: 'skipped via --skip-tests' })
        step('⊙', name, 'skipped')
      } else {
        const runner = new TestRunner(logger, root)
        const detected = runner.detect()

        if (detected.framework === 'unknown') {
          const duration = Date.now() - t0
          const detail = 'no test framework detected — skipped'
          steps.push({ name, passed: true, skipped: true, duration, detail })
          step('⊙', name, detail)
        } else {
          log(`\n  Framework : ${detected.framework}`)
          log(`  Command   : ${detected.command}\n`)

          const INNER_TIMEOUT_MS = 180_000
          const result = await Promise.race([
            runner.run({ timeoutMs: INNER_TIMEOUT_MS, env: { CI: 'true' } }),
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error('Test runner did not complete within 190s')),
                INNER_TIMEOUT_MS + 10_000
              )
            ),
          ])
          const duration = Date.now() - t0

          const detail = result.framework === 'unknown'
            ? 'no framework'
            : `${result.passing}/${result.total} passed, ${result.failing} failed, ${result.skipped} skipped`

          if (!result.passed && result.failedTests.length > 0) {
            log('\n--- Failed tests ---')
            for (const t of result.failedTests.slice(0, 20)) {
              log(`  ✗ ${t}`)
            }
            log('---')
          }

          if (!result.passed) overallPassed = false

          steps.push({ name, passed: result.passed, skipped: false, duration, detail })
          step(result.passed ? '✓' : '✗', name, detail + `  (${ms(duration)})`)

          if (options.github) {
            emitGitHubSummaryLine(result.passed ? ':white_check_mark:' : ':x:', name, detail)
          }
        }
      }
    }

    await finishCi(overallPassed, steps, startedAt, unevenDir, options, projectName, releaseLock, logger)
  } catch (error) {
    handleCommandError(error, 'CI pipeline failed')
  }
}

async function finishCi(
  passed: boolean,
  steps: StepResult[],
  startedAt: number,
  unevenDir: string,
  options: CiOptions,
  projectName: string,
  releaseLock: () => void,
  logger: Logger
): Promise<void> {
  const totalDuration = Date.now() - startedAt
  const summary: CiSummary = {
    passed,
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
  log(passed ? '  RESULT: PASSED' : '  RESULT: FAILED')
  log('')

  const jsonPath = options.output ?? path.join(unevenDir, 'ci-summary.json')
  await fs.writeFile(jsonPath, JSON.stringify(summary, null, 2), 'utf-8')
  log(`  Report: ${jsonPath}`)

  const sbomPath = path.join(unevenDir, 'sbom.json')
  if (await fileExists(sbomPath)) {
    log(`  SBOM:   ${sbomPath} (CycloneDX 1.4)`)
  }

  if (options.github && process.env.GITHUB_STEP_SUMMARY) {
    await writeGitHubStepSummary(summary, projectName, totalDuration)
  }

  logger.info(`CI pipeline ${passed ? 'passed' : 'FAILED'} in ${ms(totalDuration)}`)

  releaseLock()
  process.exit(passed ? 0 : 1)
}

const _ghSummaryLines: string[] = []

function emitGitHubSummaryLine(icon: string, name: string, detail: string) {
  _ghSummaryLines.push(`| ${icon} | ${name} | ${detail} |`)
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

  const extraLines = _ghSummaryLines.join('\n')

  const content = `## ${statusIcon} Uneven CI — ${projectName}

**Result:** ${summary.passed ? 'PASSED' : 'FAILED'}
**Duration:** ${ms(duration)}
**Timestamp:** ${summary.timestamp}

| Status | Step | Detail | Duration |
|--------|------|--------|----------|
${rows}
${extraLines ? '\n' + extraLines : ''}
`

  await fs.appendFile(summaryPath, content, 'utf-8')
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}
