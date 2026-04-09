/**
 * Timoro logger
 *
 * Writes structured logs to .timoro/log.md
 */

import * as fs from 'fs/promises'
import * as path from 'path'

export class Logger {
  private logPath: string
  private buffer: string[] = []

  constructor(logPath: string = './.timoro/log.md') {
    this.logPath = logPath
    this.initialize()
  }

  private async initialize(): Promise<void> {
    try {
      const dir = path.dirname(this.logPath)
      await fs.mkdir(dir, { recursive: true })

      // Initialize log file if it doesn't exist
      try {
        await fs.access(this.logPath)
      } catch {
        const header = `# Timoro Log — ${new Date().toISOString().split('T')[0]}\n\n`
        await fs.writeFile(this.logPath, header)
      }
    } catch (error) {
      console.error('Failed to initialize logger:', error)
    }
  }

  /**
   * Log info message
   */
  async info(message: string): Promise<void> {
    const timestamp = this.getTimestamp()
    const entry = `## [${timestamp}] ℹ️ Info\n\n${message}\n\n---\n\n`
    await this.write(entry)
  }

  /**
   * Log warning message
   */
  async warning(message: string): Promise<void> {
    const timestamp = this.getTimestamp()
    const entry = `## [${timestamp}] ⚠️ Warning\n\n${message}\n\n---\n\n`
    await this.write(entry)
  }

  /**
   * Log debug message — only printed when TIMORO_DEBUG=1
   */
  async debug(message: string): Promise<void> {
    if (process.env.TIMORO_DEBUG === '1') {
      console.debug(`[DEBUG] ${message}`)
    }
  }

  /**
   * Log error message
   */
  async error(message: string): Promise<void> {
    const timestamp = this.getTimestamp()
    const entry = `## [${timestamp}] ❌ Error\n\n${message}\n\n---\n\n`
    await this.write(entry)
  }

  /**
   * Log error detection
   */
  async errorDetected(file: string, line: number, column: number, message: string): Promise<void> {
    const entry = `## [${this.getTimestamp()}] 🔍 Error Detected\n\n` +
      `**File:** ${file}\n` +
      `**Line:** ${line} | **Column:** ${column}\n` +
      `**Message:** ${message}\n\n---\n\n`
    await this.write(entry)
  }

  /**
   * Log fix applied
   */
  async fixApplied(
    file: string,
    before: string,
    after: string,
    explanation: string
  ): Promise<void> {
    const entry = `## [${this.getTimestamp()}] ✅ Fix Applied\n\n` +
      `**File:** ${file}\n\n` +
      `**Before:**\n\`\`\`\n${before}\n\`\`\`\n\n` +
      `**After:**\n\`\`\`\n${after}\n\`\`\`\n\n` +
      `**Explanation:** ${explanation}\n\n---\n\n`
    await this.write(entry)
  }

  /**
   * Log security finding
   */
  async securityFinding(
    severity: string,
    type: string,
    file: string | undefined,
    line: number | undefined,
    description: string,
    recommendation: string
  ): Promise<void> {
    let entry = `## [${this.getTimestamp()}] 🔐 Security Finding\n\n` +
      `**Severity:** ${severity}\n` +
      `**Type:** ${type}\n`

    if (file) {
      entry += `**File:** ${file}\n`
    }
    if (line) {
      entry += `**Line:** ${line}\n`
    }

    entry += `\n**Description:** ${description}\n\n` +
      `**Recommendation:** ${recommendation}\n\n---\n\n`

    await this.write(entry)
  }

  /**
   * Get formatted timestamp
   */
  private getTimestamp(): string {
    const now = new Date()
    const hours = String(now.getHours()).padStart(2, '0')
    const minutes = String(now.getMinutes()).padStart(2, '0')
    const seconds = String(now.getSeconds()).padStart(2, '0')
    return `${hours}:${minutes}:${seconds}`
  }

  /**
   * Write to log file
   */
  private async write(content: string): Promise<void> {
    try {
      await fs.appendFile(this.logPath, content)
    } catch (error) {
      console.error('Failed to write to log:', error)
    }
  }
}
