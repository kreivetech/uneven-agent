import { createInterface } from 'readline/promises'
import chalk from 'chalk'
import type { FixSuggestion } from '../../../../interfaces/index.js'

/**
 * UserPrompter — Manages interactive terminal prompts for fix approvals.
 */
export class UserPrompter {
  private static PROMPT_TIMEOUT_MS = 30_000

  /**
   * Prompts the user to approve or skip a fix suggestion in the terminal.
   */
  static async confirmFix(suggestion: FixSuggestion): Promise<boolean> {
    if (!process.stdin.isTTY) return false

    const rl = createInterface({ input: process.stdin, output: process.stdout })

    let timeoutHandle: NodeJS.Timeout | undefined
    try {
      this.renderUI(suggestion)

      const answer = await Promise.race([
        // Add .catch so that rl.close() in finally doesn't produce an unhandled
        // rejection when the timeout wins and Node destroys the pending question.
        rl.question(chalk.cyan('  [A]pply fix / [S]kip > ')).catch(() => 'S'),
        new Promise<string>(resolve => {
          timeoutHandle = setTimeout(() => resolve('S'), this.PROMPT_TIMEOUT_MS)
        }),
      ])

      const ans = answer.trim().toUpperCase()
      return ['A', 'APPLY', 'Y', 'YES'].includes(ans)
    } finally {
      clearTimeout(timeoutHandle)
      rl.close()
    }
  }

  private static renderUI(suggestion: FixSuggestion): void {
    process.stdout.write('\n')
    process.stdout.write(chalk.bold.yellow('  ⚡ UNEVEN AUTO-FIX — Authorization Required\n'))
    process.stdout.write(chalk.dim('  ' + '─'.repeat(50) + '\n'))
    process.stdout.write(chalk.white(`  File       : ${suggestion.error.file}:${suggestion.error.line}\n`))
    process.stdout.write(chalk.white(`  Error      : ${suggestion.error.message.slice(0, 100)}\n`))
    process.stdout.write(chalk.white(`  Fix        : ${suggestion.suggestedFix.slice(0, 100)}\n`))
    process.stdout.write(chalk.hex('#a8c8ff')(`  Confidence : ${(suggestion.confidence * 100).toFixed(0)}%\n`))

    if (suggestion.afterCode && !suggestion.afterCode.trimStart().startsWith('//')) {
      process.stdout.write(chalk.dim('\n  Proposed code:\n'))
      const lines = suggestion.afterCode.split('\n').slice(0, 10)
      for (const line of lines) {
        process.stdout.write(chalk.hex('#e8edf5')(`    ${line}\n`))
      }
    }
    process.stdout.write('\n')
  }
}
