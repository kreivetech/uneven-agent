/**
 * Index command
 */

import chalk from 'chalk'
import ora from 'ora'
import { Timoro } from '../../index.js'
import { loadConfig } from '../../core/config-loader.js'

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

    const config = await loadConfig()
    config.knowledge = { ...config.knowledge, dirs }

    const timoro = new Timoro(config)
    await timoro.init()
    await timoro.index()

    spinner.succeed(chalk.green('✓ Knowledge base indexed successfully'))
    console.log(chalk.dim('\nYour project is ready for querying'))
  } catch (error) {
    spinner.fail(chalk.red('✗ Indexing failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
