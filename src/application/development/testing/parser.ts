import type { TestFramework, Logger } from '../../../interfaces/index.js'
import { sanitizeEngineError } from '../../../infrastructure/utils/llm-error.js'

export interface ParsedSummary {
  total: number
  passing: number
  failing: number
  skipped: number
  failedTests: string[]
}

/**
 * OutputParser — Responsible for extracting test metrics from raw terminal output.
 */
export class OutputParser {
  static parse(framework: TestFramework, output: string, logger: Logger): ParsedSummary {
    const defaults: ParsedSummary = { total: 0, passing: 0, failing: 0, skipped: 0, failedTests: [] }

    try {
      switch (framework) {
        case 'jest':
        case 'vitest':
          return this.parseJest(output)
        case 'mocha':
          return this.parseMocha(output)
        case 'pytest':
          return this.parsePytest(output)
        case 'cargo-test':
          return this.parseCargo(output)
        case 'go-test':
          return this.parseGo(output)
        default:
          return this.parseGeneric(output)
      }
    } catch (err) {
      logger.warn?.(`TestRunner: Failed to parse ${framework} output: ${sanitizeEngineError(err)}`)
      return defaults
    }
  }

  private static parseJest(output: string): ParsedSummary {
    const failedTests: string[] = []
    const failMatches = output.matchAll(/● (.+)/g)
    for (const m of failMatches) {
      const name = m[1].trim()
      if (!name.startsWith('Console') && !name.startsWith('----')) failedTests.push(name)
    }

    const summary = output.match(/Tests:\s+(?:(\d+) failed,\s*)?(?:(\d+) skipped,\s*)?(\d+) passed,\s*(\d+) total/)
    if (summary) {
      return {
        failing: parseInt(summary[1] ?? '0'),
        skipped: parseInt(summary[2] ?? '0'),
        passing: parseInt(summary[3] ?? '0'),
        total: parseInt(summary[4] ?? '0'),
        failedTests
      }
    }

    const passMatch = output.match(/(\d+) passing/)
    const failMatch = output.match(/(\d+) failing/)
    const passing = parseInt(passMatch?.[1] ?? '0')
    const failing = parseInt(failMatch?.[1] ?? '0')
    return { total: passing + failing, passing, failing, skipped: 0, failedTests }
  }

  private static parseMocha(output: string): ParsedSummary {
    const failedTests: string[] = []
    const failMatches = output.matchAll(/\d+\) (.+)/g)
    for (const m of failMatches) failedTests.push(m[1].trim())

    const passing = parseInt(output.match(/(\d+) passing/)?.[1] ?? '0')
    const failing = parseInt(output.match(/(\d+) failing/)?.[1] ?? '0')
    const pending = parseInt(output.match(/(\d+) pending/)?.[1] ?? '0')
    return { total: passing + failing + pending, passing, failing, skipped: pending, failedTests }
  }

  private static parsePytest(output: string): ParsedSummary {
    const failedTests: string[] = []
    const failMatches = output.matchAll(/FAILED (.+)/g)
    for (const m of failMatches) failedTests.push(m[1].trim())

    const summary = output.match(/(\d+) passed(?:, (\d+) failed)?(?:, (\d+) skipped)?/)
    const passing = parseInt(summary?.[1] ?? '0')
    const failing = parseInt(summary?.[2] ?? '0')
    const skipped = parseInt(summary?.[3] ?? '0')
    return { total: passing + failing + skipped, passing, failing, skipped, failedTests }
  }

  private static parseCargo(output: string): ParsedSummary {
    const failedTests: string[] = []
    const failMatches = output.matchAll(/test (.+) \.\.\. FAILED/g)
    for (const m of failMatches) failedTests.push(m[1].trim())

    const summary = output.match(/test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/)
    const passing = parseInt(summary?.[1] ?? '0')
    const failing = parseInt(summary?.[2] ?? '0')
    const skipped = parseInt(summary?.[3] ?? '0')
    return { total: passing + failing + skipped, passing, failing, skipped, failedTests }
  }

  private static parseGo(output: string): ParsedSummary {
    const failedTests: string[] = []
    const failMatches = output.matchAll(/--- FAIL: (.+) \(/g)
    for (const m of failMatches) failedTests.push(m[1].trim())

    const passing = (output.match(/--- PASS/g) ?? []).length
    const failing = failedTests.length
    return { total: passing + failing, passing, failing, skipped: 0, failedTests }
  }

  private static parseGeneric(output: string): ParsedSummary {
    const passing = parseInt(output.match(/(\d+) pass(?:ed|ing)/i)?.[1] ?? '0')
    const failing = parseInt(output.match(/(\d+) fail(?:ed|ing)/i)?.[1] ?? '0')
    return { total: passing + failing, passing, failing, skipped: 0, failedTests: [] }
  }
}
