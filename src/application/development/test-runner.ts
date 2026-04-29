/**
 * Auto-Test Runner (Orchestrator)
 *
 * Coordinates detection, execution, and parsing of tests across various frameworks.
 * Decoupled into specialized components: FrameworkDetector, TestExecutor, and OutputParser.
 */

import * as path from 'path'
import { Logger, TestResult, TestRunnerConfig } from '../../interfaces/index.js'
import { FrameworkDetector } from './testing/detector.js'
import { TestExecutor } from './testing/executor.js'
import { OutputParser } from './testing/parser.js'

export class TestRunner {
  private logger: Logger
  private projectRoot: string

  constructor(logger: Logger, projectRoot: string = process.cwd()) {
    this.logger = logger
    this.projectRoot = projectRoot
  }

  detect() {
    return FrameworkDetector.detect(this.projectRoot, this.logger)
  }

  /**
   * Run tests and return a standardized result.
   */
  async run(config: TestRunnerConfig = {}): Promise<TestResult> {
    const { framework, command, rule } = FrameworkDetector.detect(this.projectRoot, this.logger)
    const timeoutMs = config.timeoutMs ?? 120_000

    if (framework === 'unknown' || !command) {
      this.logger.warn?.('TestRunner: No test framework detected — skipping tests')
      return this.unknownResult()
    }

    // Build final command with file scoping if requested
    let fullCommand = command
    if (config.targetFile && rule?.relatedFileFlag) {
      fullCommand += ' ' + rule.relatedFileFlag(config.targetFile)
    }

    this.logger.info(`TestRunner: Running ${framework} tests`)
    this.logger.debug?.(`TestRunner: $ ${fullCommand}`)

    const execResult = await TestExecutor.execute(
      fullCommand,
      this.projectRoot,
      this.logger,
      timeoutMs,
      config.env
    )

    const parsed = OutputParser.parse(framework, execResult.output, this.logger)

    const result: TestResult = {
      framework,
      passed: !execResult.timedOut && execResult.exitCode === 0,
      total: parsed.total,
      passing: parsed.passing,
      failing: execResult.timedOut ? 0 : parsed.failing,
      skipped: parsed.skipped,
      duration: execResult.duration,
      output: execResult.output.slice(-4000), // Keep last 4KB for visibility
      failedTests: parsed.failedTests,
    }

    this.logFinalStatus(result, execResult.timedOut, timeoutMs)

    return result
  }

  /**
   * High-level validation helper for the fix engine.
   */
  async validateFix(
    filePath: string,
    config: TestRunnerConfig = {}
  ): Promise<{ validated: boolean; result: TestResult; reason?: string }> {
    this.logger.info(`TestRunner: Validating fix for ${path.relative(this.projectRoot, filePath)}`)

    const result = await this.run({ ...config, targetFile: filePath })

    if (result.framework === 'unknown') {
      return {
        validated: true,
        result,
        reason: 'No test framework detected — fix applied without test validation',
      }
    }

    if (result.passed) {
      return { validated: true, result }
    }

    const reason = result.failedTests.length > 0
      ? `${result.failing} test(s) failed after fix: ${result.failedTests.slice(0, 3).join(', ')}`
      : `Tests failed after fix (exit code ${result.passed ? 0 : 'non-zero'})`

    return { validated: false, result, reason }
  }

  private logFinalStatus(result: TestResult, timedOut: boolean, timeoutMs: number): void {
    if (timedOut) {
      this.logger.warn?.(`TestRunner: Timed out after ${timeoutMs}ms`)
    } else if (result.passed) {
      this.logger.info(
        `TestRunner: ✓ All tests passed (${result.passing}/${result.total}) in ${result.duration}ms`
      )
    } else {
      this.logger.warn?.(
        `TestRunner: ✗ ${result.failing} test(s) failed (${result.passing}/${result.total})`
      )
      for (const t of result.failedTests.slice(0, 5)) {
        this.logger.warn?.(`  ✗ ${t}`)
      }
    }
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
