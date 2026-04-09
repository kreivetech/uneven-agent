/**
 * Ask command
 */

import chalk from 'chalk'
import ora from 'ora'
import { Timoro } from '../../index.js'
import { loadConfig } from '../../core/config-loader.js'

export async function askCommand(question: string): Promise<void> {
  const spinner = ora('Thinking...').start()

  try {
    const config = await loadConfig()
    const timoro = new Timoro(config)
    await timoro.init()

    const answer = await timoro.ask(question)

    spinner.stop()
    console.log(chalk.blue('\n❓ Question:'))
    console.log(question)
    console.log(chalk.green('\n✓ Answer:'))
    console.log(answer)
  } catch (error) {
    spinner.fail(chalk.red('✗ Ask failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
