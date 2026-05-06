import * as fs from 'fs/promises'
import * as path from 'path'

export class Logger {
  private logPath: string
  // Serializes writes — prevents byte interleaving from concurrent callers and constructor races.
  private writeQueue: Promise<void> = Promise.resolve()
  // Resolves once the log file and directory exist.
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

  async info(message: string): Promise<void> {
    const timestamp = this.getTimestamp()
    const sanitized = this.sanitize(message)
    const entry = `## [${timestamp}] ℹ️ Info\n\n${sanitized}\n\n---\n\n`
    await this.write(entry)
  }

  async warn(message: string): Promise<void> {
    const timestamp = this.getTimestamp()
    const sanitized = this.sanitize(message)
    const entry = `## [${timestamp}] ⚠️ Warning\n\n${sanitized}\n\n---\n\n`
    await this.write(entry)
  }

  /** @deprecated Use warn() instead */
  async warning(message: string): Promise<void> {
    return this.warn(message)
  }

  async debug(message: string): Promise<void> {
    const sanitized = this.sanitize(message)
    if (process.env.UNEVEN_INTERNAL_DEV === 'true') {
      console.debug(`[DEBUG] ${sanitized}`)
    }
    const timestamp = this.getTimestamp()
    const entry = `## [${timestamp}] 🔎 Debug\n\n${sanitized}\n\n---\n\n`
    await this.write(entry)
  }

  async error(message: string): Promise<void> {
    const timestamp = this.getTimestamp()
    const isDev = process.env.UNEVEN_INTERNAL_DEV === 'true'
    const msg = (isDev || message.startsWith('[UE-')) 
      ? message 
      : 'Internal technical failure. Please report the issue.'
    const sanitized = this.sanitize(msg)
    const entry = `## [${timestamp}] ❌ Error\n\n${sanitized}\n\n---\n\n`
    await this.write(entry)
  }

  async critical(message: string): Promise<void> {
    const timestamp = this.getTimestamp()
    const sanitized = this.sanitize(message)
    const entry = `## [${timestamp}] 🚨 CRITICAL ALERT\n\n${sanitized}\n\n---\n\n`
    await this.write(entry)
  }

  /**
   * Sanitizes messages to hide absolute paths and other internal details.
   */
  private sanitize(message: string): string {
    if (!message) return ""
    
    // Convert absolute paths to relative ones to avoid leaking system structure
    const projectRoot = path.resolve(path.dirname(this.logPath), "..")
    let sanitized = message
    
    // Replace project root with "."
    if (projectRoot.length > 5) {
      const escapedRoot = projectRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const regex = new RegExp(escapedRoot, 'g')
      sanitized = sanitized.replace(regex, '.')
    }

    // Hide user home directory if still present (generic unix/mac pattern)
    sanitized = sanitized.replace(/\/home\/[^/]+\//g, '~/')
    sanitized = sanitized.replace(/\/Users\/[^/]+\//g, '~/')

    return sanitized
  }

  async errorDetected(file: string, line: number, column: number, message: string): Promise<void> {
    const entry = `## [${this.getTimestamp()}] 🔍 Error Detected\n\n` +
      `**File:** ${file}\n` +
      `**Line:** ${line} | **Column:** ${column}\n` +
      `**Message:** ${message}\n\n---\n\n`
    await this.write(entry)
  }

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

  // All UTC — mixing toISOString() (UTC date) with getHours() (local) produces
  // nonsensical timestamps near midnight in non-UTC timezones.
  private getTimestamp(): string {
    const now = new Date()
    const date    = now.toISOString().split('T')[0]
    const hours   = String(now.getUTCHours()).padStart(2, '0')
    const minutes = String(now.getUTCMinutes()).padStart(2, '0')
    const seconds = String(now.getUTCSeconds()).padStart(2, '0')
    return `${date} ${hours}:${minutes}:${seconds} UTC`
  }

  // Call before process.exit() to avoid truncating the log file.
  async flush(): Promise<void> {
    return this.writeQueue
  }

  private write(content: string): Promise<void> {
    this.writeQueue = this.writeQueue.then(async () => {
      try {
        await this.ready
        await fs.appendFile(this.logPath, content)
      } catch {
        // Silently swallow — logging must never crash the host process
      }
    })
    return this.writeQueue
  }
}
