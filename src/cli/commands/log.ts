/**
 * Log command
 */

import * as fs from 'fs'
import * as path from 'path'
import chalk from 'chalk'

export async function logCommand(): Promise<void> {
  const { findProjectRoot } = await import('../../infrastructure/index.js')
  const root = await findProjectRoot()
  const logPath = path.join(root, '.uneven/log.md')

  try {
    if (!fs.existsSync(logPath)) {
      console.log(chalk.yellow('No log file found. Run: uneven-ai init'))
      return
    }

    console.log(chalk.blue('Uneven Log:\n'))
    await new Promise<void>((resolve, reject) => {
      const stream = fs.createReadStream(logPath, { encoding: 'utf-8' })
      stream.pipe(process.stdout, { end: false })
      stream.on('end', resolve)
      stream.on('error', reject)
    })
    process.stdout.write('\n')
  } catch (error) {
    console.error(chalk.red(`  Failed to read log: ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
