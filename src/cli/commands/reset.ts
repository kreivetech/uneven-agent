import * as fs from 'fs/promises'
import * as path from 'path'
import chalk from 'chalk'
import ora from 'ora'
import { findProjectRoot } from '../../infrastructure/index.js'
import { SessionManager } from '../../domain/index.js'
import { IncrementalIndex } from '../../application/index.js'
import { handleCommandError } from '../errors.js'

export async function resetCommand(): Promise<void> {
  try {
    const spinner = ora('Resetting Uneven...').start()

    try {
      const root = await findProjectRoot()
      const timroDir = path.join(root, '.uneven')

      const session = new SessionManager(root)
      session.emergencyReleaseLock()

      new IncrementalIndex(root).clear()

      try {
        await fs.rm(path.join(timroDir, 'cache'), { recursive: true, force: true })
        spinner.text = 'Cleared embeddings cache'
      } catch {
        // ignore
      }

      try {
        await fs.rm(path.join(timroDir, 'vectors.json'), { force: true })
        await fs.rm(path.join(timroDir, 'vectors.usearch'), { force: true })
        spinner.text = 'Cleared vector store'
      } catch {
        // ignore
      }

      session.destroy()

      const logPath = path.join(timroDir, 'log.md')
      const header = `# Uneven Log — ${new Date().toISOString().split('T')[0]}\n\n`
      await fs.writeFile(logPath, header)
      spinner.text = 'Reset log file'

      spinner.succeed(chalk.green('✓ Uneven reset successfully'))
      console.log(chalk.dim('\nNext step: uneven-ai index\n'))
    } catch (error) {
      if (spinner.isSpinning) spinner.stop()
      handleCommandError(error, 'Reset failed')
    }
  } catch (error) {
    handleCommandError(error, 'Reset command failed')
  }
}
