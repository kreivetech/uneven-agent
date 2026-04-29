/**
 * Uneven logger
 *
 * Writes structured logs to .uneven/log.md
 */

import * as fs from 'fs/promises'
import * as path from 'path'

export class Logger {
  private logPath: string
  /**
   * Write queue — serializes all appendFile calls through a promise chain.
   * Prevents byte interleaving when two async paths log simultaneously within
   * the same process, and prevents the constructor fire-and-forget race.
   */
  private writeQueue: Promise<void> = Promise.resolve()
  /** Resolves once the log file and directory exist */
  private ready: Promise<void>

  constructor(logPath: string = './.uneven/log.md') {
    this.logPath = logPath
    this.ready = this.initialize()
  }

  private async initialize(): Promise<void> {
    try {
      const dir = path.dirname(this.logPath)
      await fs.mkdir(dir, { recursive: true })
      try {
        await fs.access(this.logPath)
      } catch {
        const header = `# Uneven Log — ${new Date().toISOString().split('T')[0]}\n\n`
        await fs.writeFile(this.logPath, header)
      }
    } catch {
      // Logger failure must never crash the host process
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
  async warn(message: string): Promise<void> {
    const timestamp = this.getTimestamp()
    const entry = `## [${timestamp}] ⚠️ Warning\n\n${message}\n\n---\n\n`
    await this.write(entry)
  }

  /**
   * Alias for warn()
   * @deprecated Use warn() instead
   */
  async warning(message: string): Promise<void> {
    return this.warn(message)
  }

  /**
   * Log debug message — always written to log file; also printed to stdout when UNEVEN_DEBUG=1.
   */
  async debug(message: string): Promise<void> {
    if (process.env.UNEVEN_DEBUG === '1') {
      console.debug(`[DEBUG] ${message}`)
    }
    const timestamp = this.getTimestamp()
    const entry = `## [${timestamp}] 🔎 Debug\n\n${message}\n\n---\n\n`
    await this.write(entry)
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
   * Log critical security alert
   */
  async critical(message: string): Promise<void> {
    const timestamp = this.getTimestamp()
    const entry = `## [${timestamp}] 🚨 CRITICAL ALERT\n\n${message}\n\n---\n\n`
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
    // Escape any sequence of 3+ backticks inside before/after so they cannot
    // prematurely close the fenced Markdown code block. Insert a zero-width
    // space (U+200B) after the 2nd backtick to break the fence sequence.
    const escapeFence = (s: string) => s.replace(/(`{2,})/g, (m) => m.slice(0, 2) + '\u200b' + m.slice(2))
    const entry = `## [${this.getTimestamp()}] ✅ Fix Applied\n\n` +
      `**File:** ${file}\n\n` +
      `**Before:**\n\`\`\`\n${escapeFence(before)}\n\`\`\`\n\n` +
      `**After:**\n\`\`\`\n${escapeFence(after)}\n\`\`\`\n\n` +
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
    // `if (line)` was falsy for line === 0, silently omitting the field.
    // Several parsers legitimately emit line:0 for errors without a known
    // position. Use != null so 0 is written but undefined/null is still skipped.
    if (line != null) {
      entry += `**Line:** ${line}\n`
    }

    entry += `\n**Description:** ${description}\n\n` +
      `**Recommendation:** ${recommendation}\n\n---\n\n`

    await this.write(entry)
  }

  /**
   * Get formatted timestamp in UTC.
   * All components use UTC methods so the date and time always refer to the
   * same instant — mixing toISOString() (UTC date) with getHours() (local)
   * would produce a nonsensical timestamp near midnight in non-UTC timezones.
   */
  private getTimestamp(): string {
    const now = new Date()
    const date    = now.toISOString().split('T')[0]
    const hours   = String(now.getUTCHours()).padStart(2, '0')
    const minutes = String(now.getUTCMinutes()).padStart(2, '0')
    const seconds = String(now.getUTCSeconds()).padStart(2, '0')
    return `${date} ${hours}:${minutes}:${seconds} UTC`
  }

  /**
   * Wait for all enqueued log writes to complete.
   * Call this before process.exit() to avoid truncating the log file.
   */
  async flush(): Promise<void> {
    return this.writeQueue
  }

  /**
   * Write to log file — serialized through the write queue so concurrent
   * callers within the same process never interleave bytes.
   */
  private write(content: string): Promise<void> {
    this.writeQueue = this.writeQueue.then(async () => {
      try {
        await this.ready          // ensure dir + file exist first
        await fs.appendFile(this.logPath, content)
      } catch {
        // Silently swallow — logging must never crash the host process
      }
    })
    return this.writeQueue
  }
}
