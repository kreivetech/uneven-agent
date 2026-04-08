/**
 * Ask command
 */

import chalk from 'chalk'
import ora from 'ora'
import { Timoro, TimoroConfig } from '../../index.js'

export async function askCommand(question: string): Promise<void> {
  const spinner = ora('Thinking...').start()

  try {
    const config: TimoroConfig = {
      brain: { provider: 'local', model: 'llama3.2' },
      knowledge: { dirs: ['./src'] },
      log: { path: './.timoro/log.md' },
    }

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
    throw error
  }
}
