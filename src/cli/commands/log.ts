/**
 * Log command
 */

import * as fs from 'fs'
import * as path from 'path'
import chalk from 'chalk'

export async function logCommand(): Promise<void> {
  const logPath = path.join(process.cwd(), '.timoro/log.md')

  try {
    if (!fs.existsSync(logPath)) {
      console.log(chalk.yellow('No log file found. Run: timoro init'))
      return
    }

    const content = fs.readFileSync(logPath, 'utf-8')
    console.log(chalk.blue('Timoro Log:\n'))
    console.log(content)
  } catch (error) {
    console.error(chalk.red(`  Failed to read log: ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
