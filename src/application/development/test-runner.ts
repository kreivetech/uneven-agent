/**
 * Auto-Test Runner
 *
 * Detects the test framework in the project (Jest, Vitest, Mocha, Pytest,
 * Cargo test, Go test, etc.), runs tests after a fix is applied, and
 * validates whether the correction was successful.
 *
 * Used by the fix engine to confirm fixes don't break existing tests.
 */

import { execSync, spawn } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { Logger } from '../../infrastructure/index.js'

// ─── Types ────────────────────────────────────────────────────────────────────

export type TestFramework =
  | 'jest'
  | 'vitest'
  | 'mocha'
  | 'jasmine'
  | 'pytest'
  | 'cargo-test'
  | 'go-test'
  | 'phpunit'
  | 'rspec'
  | 'unknown'

export interface TestResult {
  framework: TestFramework
  passed: boolean
  total: number
  passing: number
  failing: number
  skipped: number
  duration: number      // ms
  output: string
  failedTests: string[] // names of failing tests
}

export interface TestRunnerConfig {
  timeoutMs?: number     // default: 120_000 (2 min)
  targetFile?: string    // run only tests related to this file (if framework supports)
  env?: Record<string, string>
}

// ─── Framework Detection ──────────────────────────────────────────────────────

const DETECTION_RULES: Array<{
  framework: TestFramework
  check: (root: string) => boolean
  command: string
  relatedFileFlag?: (file: string) => string  // flag to run only related tests
}> = [
  {
    framework: 'vitest',
    check: root =>
      hasPackage(root, 'vitest') ||
      hasScript(root, 'vitest') ||
      fileExists(root, 'vite.config.ts') ||
      fileExists(root, 'vitest.config.ts'),
    command: 'npx vitest run --reporter=verbose',
    relatedFileFlag: file => `--testPathPattern=${escapeRegex(path.basename(file, path.extname(file)))}`,
  },
  {
    framework: 'jest',
    check: root =>
      hasPackage(root, 'jest') ||
      hasPackage(root, '@jest/core') ||
      hasScript(root, 'jest') ||
      fileExists(root, 'jest.config.ts') ||
      fileExists(root, 'jest.config.js') ||
      fileExists(root, 'jest.config.json'),
    command: 'npx jest --no-coverage',
    relatedFileFlag: file => `--testPathPattern=${escapeRegex(path.basename(file, path.extname(file)))}`,
  },
  {
    framework: 'mocha',
    check: root =>
      hasPackage(root, 'mocha') ||
      hasScript(root, 'mocha') ||
      fileExists(root, '.mocharc.js') ||
      fileExists(root, '.mocharc.json') ||
      fileExists(root, '.mocharc.yml'),
    command: 'npx mocha --reporter spec',
    relatedFileFlag: file => `--grep "${path.basename(file, path.extname(file))}"`,
  },
  {
    framework: 'jasmine',
    check: root =>
      hasPackage(root, 'jasmine') ||
      fileExists(root, 'jasmine.json') ||
      fileExists(root, 'spec/support/jasmine.json'),
    command: 'npx jasmine',
  },
  {
    framework: 'pytest',
    check: root =>
      fileExists(root, 'pytest.ini') ||
      fileExists(root, 'pyproject.toml') ||
      fileExists(root, 'setup.cfg') ||
      fileExists(root, 'conftest.py'),
    command: 'python -m pytest -v',
    relatedFileFlag: file => path.dirname(file),
  },
  {
    framework: 'cargo-test',
    check: root =>
      fileExists(root, 'Cargo.toml'),
    command: 'cargo test',
  },
  {
    framework: 'go-test',
    check: root =>
      fileExists(root, 'go.mod'),
    command: 'go test ./...',
  },
  {
    framework: 'phpunit',
    check: root =>
      fileExists(root, 'phpunit.xml') ||
      fileExists(root, 'phpunit.xml.dist') ||
      hasPackage(root, 'phpunit/phpunit'),
    command: 'vendor/bin/phpunit',
  },
  {
    framework: 'rspec',
    check: root =>
      fileExists(root, 'Gemfile') &&
      (fileExists(root, '.rspec') || fileExists(root, 'spec/spec_helper.rb')),
    command: 'bundle exec rspec',
    relatedFileFlag: file => `spec/${path.basename(file, path.extname(file))}_spec.rb`,
  },
]

// ─── TestRunner ───────────────────────────────────────────────────────────────

export class TestRunner {
  private logger: Logger
  private projectRoot: string

  constructor(logger: Logger, projectRoot: string = process.cwd()) {
    this.logger = logger
    this.projectRoot = projectRoot
  }

  /**
   * Detect the test framework used in the project.
   */
  detect(): { framework: TestFramework; command: string } {
    for (const rule of DETECTION_RULES) {
      if (rule.check(this.projectRoot)) {
        this.logger.debug(`TestRunner: Detected framework '${rule.framework}'`)
        return { framework: rule.framework, command: rule.command }
      }
    }
    return { framework: 'unknown', command: '' }
  }

  /**
   * Run all tests and return the result.
   */
  async run(config: TestRunnerConfig = {}): Promise<TestResult> {
    const { framework, command } = this.detect()
    const timeoutMs = config.timeoutMs ?? 120_000

    if (framework === 'unknown' || !command) {
      this.logger.warning('TestRunner: No test framework detected — skipping tests')
      return this.unknownResult()
    }

    // Build command with optional file-scoped flag
    let fullCommand = command
    if (config.targetFile) {
      const rule = DETECTION_RULES.find(r => r.framework === framework)
      if (rule?.relatedFileFlag) {
        fullCommand += ' ' + rule.relatedFileFlag(config.targetFile)
      }
    }

    this.logger.info(`TestRunner: Running ${framework} tests`)
    this.logger.debug(`TestRunner: $ ${fullCommand}`)

    const start = Date.now()

    return new Promise(resolve => {
      let output = ''
      let timedOut = false
      let processExited = false
      // Hard cap on buffered output to prevent OOM on tests that generate huge stdout
      const MAX_OUTPUT_BYTES = 2 * 1024 * 1024 // 2 MB

      const child = spawn('sh', ['-c', fullCommand], {
        cwd: this.projectRoot,
        env: { ...process.env, ...(config.env ?? {}), CI: 'true', FORCE_COLOR: '0' },
      })

      child.stdout.on('data', (chunk: Buffer) => {
        if (output.length < MAX_OUTPUT_BYTES) output += chunk.toString()
      })
      child.stderr.on('data', (chunk: Buffer) => {
        if (output.length < MAX_OUTPUT_BYTES) output += chunk.toString()
      })

      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGTERM')
        // Give the process 5 s to exit gracefully, then SIGKILL.
        // Track actual process exit (not child.killed which is set immediately on kill())
        // to avoid sending SIGKILL to a recycled PID after the process already exited.
        const killTimer = setTimeout(() => {
          if (!processExited) child.kill('SIGKILL')
        }, 5_000)
        child.once('close', () => clearTimeout(killTimer))
      }, timeoutMs)

      child.on('close', exitCode => {
        processExited = true
        clearTimeout(timer)
        const duration = Date.now() - start
        const passed = !timedOut && exitCode === 0

        const parsed = this.parseOutput(framework, output)

        const result: TestResult = {
          framework,
          passed,
          total: parsed.total,
          passing: parsed.passing,
          failing: timedOut ? 0 : parsed.failing,
          skipped: parsed.skipped,
          duration,
          output: output.slice(-4000), // keep last 4KB
          failedTests: parsed.failedTests,
        }

        if (timedOut) {
          this.logger.warning(`TestRunner: Timed out after ${timeoutMs}ms`)
        } else if (passed) {
          this.logger.info(
            `TestRunner: ✓ All tests passed (${parsed.passing}/${parsed.total}) in ${duration}ms`
          )
        } else {
          this.logger.warning(
            `TestRunner: ✗ ${parsed.failing} test(s) failed (${parsed.passing}/${parsed.total})`
          )
          for (const t of parsed.failedTests.slice(0, 5)) {
            this.logger.warning(`  ✗ ${t}`)
          }
        }

        resolve(result)
      })
    })
  }

  /**
   * Run tests and validate that a fix didn't break anything.
   * Returns { validated: true } if tests pass, { validated: false, reason } otherwise.
   */
  async validateFix(
    filePath: string,
    config: TestRunnerConfig = {}
  ): Promise<{ validated: boolean; result: TestResult; reason?: string }> {
    this.logger.info(`TestRunner: Validating fix for ${path.relative(this.projectRoot, filePath)}`)

    const result = await this.run({ ...config, targetFile: filePath })

    if (result.framework === 'unknown') {
      return {
        validated: true, // no tests = cannot invalidate
        result,
        reason: 'No test framework detected — fix applied without test validation',
      }
    }

    if (result.passed) {
      return { validated: true, result }
    }

    const reason = result.failedTests.length > 0
      ? `${result.failing} test(s) failed after fix: ${result.failedTests.slice(0, 3).join(', ')}`
      : `Tests failed after fix (exit code non-zero)`

    return { validated: false, result, reason }
  }

  // ── Output Parsers ────────────────────────────────────────────────────────

  private parseOutput(
    framework: TestFramework,
    output: string
  ): { total: number; passing: number; failing: number; skipped: number; failedTests: string[] } {
    const defaults = { total: 0, passing: 0, failing: 0, skipped: 0, failedTests: [] as string[] }

    try {
      switch (framework) {
        case 'jest':
        case 'vitest':
          return this.parseJestOutput(output)
        case 'mocha':
          return this.parseMochaOutput(output)
        case 'pytest':
          return this.parsePytestOutput(output)
        case 'cargo-test':
          return this.parseCargoOutput(output)
        case 'go-test':
          return this.parseGoOutput(output)
        default:
          return this.parseGenericOutput(output)
      }
    } catch (err) {
      this.logger.warning(
        `TestRunner: Failed to parse ${framework} output: ${err instanceof Error ? err.message : String(err)}`
      )
      return defaults
    }
  }

  private parseJestOutput(output: string) {
    const failedTests: string[] = []

    // Extract failed test names: "● TestSuite > test name"
    const failMatches = output.matchAll(/● (.+)/g)
    for (const m of failMatches) {
      const name = m[1].trim()
      if (!name.startsWith('Console') && !name.startsWith('----')) {
        failedTests.push(name)
      }
    }

    // "Tests: X failed, Y passed, Z total" or "Tests: X passed, Y total"
    const summary = output.match(/Tests:\s+(?:(\d+) failed,\s*)?(?:(\d+) skipped,\s*)?(\d+) passed,\s*(\d+) total/)
    if (summary) {
      const failing = parseInt(summary[1] ?? '0')
      const skipped = parseInt(summary[2] ?? '0')
      const passing = parseInt(summary[3] ?? '0')
      const total = parseInt(summary[4] ?? '0')
      return { total, passing, failing, skipped, failedTests }
    }

    // Fallback: "X passing"
    const passMatch = output.match(/(\d+) passing/)
    const failMatch = output.match(/(\d+) failing/)
    const passing = parseInt(passMatch?.[1] ?? '0')
    const failing = parseInt(failMatch?.[1] ?? '0')
    return { total: passing + failing, passing, failing, skipped: 0, failedTests }
  }

  private parseMochaOutput(output: string) {
    const failedTests: string[] = []
    const failMatches = output.matchAll(/\d+\) (.+)/g)
    for (const m of failMatches) failedTests.push(m[1].trim())

    const passing = parseInt(output.match(/(\d+) passing/)?.[1] ?? '0')
    const failing = parseInt(output.match(/(\d+) failing/)?.[1] ?? '0')
    const pending = parseInt(output.match(/(\d+) pending/)?.[1] ?? '0')
    return { total: passing + failing + pending, passing, failing, skipped: pending, failedTests }
  }

  private parsePytestOutput(output: string) {
    const failedTests: string[] = []
    const failMatches = output.matchAll(/FAILED (.+)/g)
    for (const m of failMatches) failedTests.push(m[1].trim())

    const summary = output.match(/(\d+) passed(?:, (\d+) failed)?(?:, (\d+) skipped)?/)
    const passing = parseInt(summary?.[1] ?? '0')
    const failing = parseInt(summary?.[2] ?? '0')
    const skipped = parseInt(summary?.[3] ?? '0')
    return { total: passing + failing + skipped, passing, failing, skipped, failedTests }
  }

  private parseCargoOutput(output: string) {
    const failedTests: string[] = []
    const failMatches = output.matchAll(/test (.+) \.\.\. FAILED/g)
    for (const m of failMatches) failedTests.push(m[1].trim())

    const summary = output.match(/test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/)
    const passing = parseInt(summary?.[1] ?? '0')
    const failing = parseInt(summary?.[2] ?? '0')
    const skipped = parseInt(summary?.[3] ?? '0')
    return { total: passing + failing + skipped, passing, failing, skipped, failedTests }
  }

  private parseGoOutput(output: string) {
    const failedTests: string[] = []
    const failMatches = output.matchAll(/--- FAIL: (.+) \(/g)
    for (const m of failMatches) failedTests.push(m[1].trim())

    const passing = (output.match(/--- PASS/g) ?? []).length
    const failing = failedTests.length
    return { total: passing + failing, passing, failing, skipped: 0, failedTests }
  }

  private parseGenericOutput(output: string) {
    const passing = parseInt(output.match(/(\d+) pass(?:ed|ing)/i)?.[1] ?? '0')
    const failing = parseInt(output.match(/(\d+) fail(?:ed|ing)/i)?.[1] ?? '0')
    return { total: passing + failing, passing, failing, skipped: 0, failedTests: [] }
  }

  private unknownResult(): TestResult {
    return {
      framework: 'unknown',
      passed: true,
      total: 0,
      passing: 0,
      failing: 0,
      skipped: 0,
      duration: 0,
      output: '',
      failedTests: [],
    }
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function hasPackage(root: string, pkg: string): boolean {
  try {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    return !!(pkgJson.dependencies?.[pkg] || pkgJson.devDependencies?.[pkg])
  } catch {
    return false
  }
}

function hasScript(root: string, keyword: string): boolean {
  try {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    return Object.values(pkgJson.scripts ?? {}).some((s: any) =>
      String(s).includes(keyword)
    )
  } catch {
    return false
  }
}

function fileExists(root: string, file: string): boolean {
  return fs.existsSync(path.join(root, file))
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
