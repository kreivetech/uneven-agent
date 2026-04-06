/**
 * Index command
 */

import chalk from 'chalk'
import ora from 'ora'
import { Timoro, TimoroConfig } from '../../index'

export async function indexCommand(): Promise<void> {
  const spinner = ora('Indexing knowledge base...').start()

  try {
    const config: TimoroConfig = {
      brain: { provider: 'local', model: 'llama3.2' },
      knowledge: { dirs: ['./src'] },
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
