/**
 * Supported test frameworks by the Uneven AI engine.
 */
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

/**
 * Standardized test result for consistent reporting across ecosystems.
 */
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

/**
 * Configuration for the automated test runner.
 */
export interface TestRunnerConfig {
  timeoutMs?: number
  targetFile?: string
  env?: Record<string, string>
}
