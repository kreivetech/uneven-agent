import { execFile } from 'child_process'
import * as fs from 'fs/promises'
import * as path from 'path'
import { promisify } from 'util'
import { DepAuditResult } from '../../interfaces/dependency-audit.js'
import { parseNpmAudit } from '../../utils/dependency-helpers.js'
import { sanitizeEngineError } from '../../infrastructure/utils/llm-error.js'

const execFileAsync = promisify(execFile)

/**
 * DepAuditor — basic CVE check for npm dependencies (free tier).
 * Refactored as a lean orchestrator that delegates parsing to global helpers.
 */
export class DepAuditor {
  constructor(private cwd: string = process.cwd()) {}

  /**
   * Executes the npm audit command and returns a structured result.
   * Gracefully skips if package.json is missing or npm audit fails.
   */
  async audit(): Promise<DepAuditResult> {
    if (!await this.isNpmProject()) {
      return { vulnerabilities: [], skipped: true }
    }

    try {
      const { stdout } = await execFileAsync('npm', ['audit', '--json'], {
        cwd: this.cwd,
        timeout: 30_000,
      })
      return { vulnerabilities: parseNpmAudit(stdout), skipped: false }
    } catch (err: any) {
      // npm audit exits with code 1 when vulnerabilities are found, but stdout still contains valid JSON
      if (err.stdout) {
        return { vulnerabilities: parseNpmAudit(err.stdout as string), skipped: false }
      }

      // Handle network errors, npm not found, etc.
      return {
        vulnerabilities: [],
        skipped: true,
        error: sanitizeEngineError(err),
      }
    }
  }

  private async isNpmProject(): Promise<boolean> {
    try {
      await fs.access(path.join(this.cwd, 'package.json'))
      return true
    } catch {
      return false
    }
  }
}

// Re-exporting helpers and interfaces for convenience (maintaining compatibility)
export * from '../../interfaces/dependency-audit.js'
export * from '../../utils/dependency-helpers.js'
