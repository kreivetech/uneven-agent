/**
 * Index command
 */

import chalk from 'chalk'
import ora from 'ora'
import { Timoro, TimoroConfig } from '../../index.js'

export async function indexCommand(options: { dir?: string; full?: boolean } = {}): Promise<void> {
  const spinner = ora('Indexing knowledge base...').start()

  try {
    // --full: clear incremental state first, forcing complete re-index
    if (options.full) {
      const { IncrementalIndex } = await import('../../core/incremental-index.js')
      new IncrementalIndex().clear()
      spinner.text = 'Full re-index: cleared incremental state'
    }

    const dirs = options.dir ? [options.dir] : ['./src']

    const config: TimoroConfig = {
      brain: { provider: 'local', model: 'llama3.2' },
      knowledge: { dirs },
      log: { path: './.timoro/log.md' },
    }

    const timoro = new Timoro(config)
    await timoro.init()
    await timoro.index()

    spinner.succeed(chalk.green('✓ Knowledge base indexed successfully'))
    console.log(chalk.dim('\nYour project is ready for querying'))
  } catch (error) {
    spinner.fail(chalk.red('✗ Indexing failed'))
    throw error
  }
}
