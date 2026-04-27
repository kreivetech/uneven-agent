/**
 * Reset command
 */

import * as fs from 'fs/promises'
import * as path from 'path'
import chalk from 'chalk'
import ora from 'ora'
import { loadConfig, findProjectRoot } from '../../infrastructure/index.js'
import { SessionManager } from '../../domain/index.js'
import { IncrementalIndex } from '../../application/index.js'

export async function resetCommand(): Promise<void> {
  const spinner = ora('Resetting Uneven...').start()

  try {
    const root = await findProjectRoot()
    const timroDir = path.join(root, '.uneven')

    // Emergency lock release (per UNEVEN_WRITE_LOCK_PROTOCOL.md)
    const session = new SessionManager(root)
    session.emergencyReleaseLock()

    // Clear incremental index state
    new IncrementalIndex(root).clear()

    // Remove cache and vectors
    try {
      await fs.rm(path.join(timroDir, 'cache'), { recursive: true, force: true })
      spinner.text = 'Cleared embeddings cache'
    } catch {
      // ignore
    }

    try {
      await fs.rm(path.join(timroDir, 'vectors.json'), { force: true })
      spinner.text = 'Cleared vector store'
    } catch {
      // ignore
    }

    // Destroy session (staleness reset to unknown)
    session.destroy()

    // Create fresh log
    const logPath = path.join(timroDir, 'log.md')
    const header = `# Uneven Log — ${new Date().toISOString().split('T')[0]}\n\n`
    await fs.writeFile(logPath, header)
    spinner.text = 'Reset log file'

    spinner.succeed(chalk.green('✓ Uneven reset successfully'))
    console.log(chalk.dim('\nNext step: uneven-ai index\n'))
  } catch (error) {
    spinner.fail(chalk.red('✗ Reset failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
