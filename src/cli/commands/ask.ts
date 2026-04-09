/**
 * Ask command
 */

import chalk from 'chalk'
import ora from 'ora'
import { Timoro } from '../../index.js'
import { loadConfig } from '../../core/config-loader.js'
import { t, blank } from '../theme.js'

export async function askCommand(question: string): Promise<void> {
  const spinner = ora({ text: t.dim('Thinking...'), color: 'blue' }).start()

  try {
    const config = await loadConfig()
    const timoro = new Timoro(config)
    await timoro.init()

    const answer = await timoro.ask(question)

    spinner.stop()
    blank()
    console.log(t.dim('  ┌─ Question'))
    console.log(t.dim('  │  ') + t.accent(question))
    console.log(t.dim('  │'))
    console.log(t.dim('  └─ Answer'))
    blank()

    // indent each answer line
    for (const line of answer.split('\n')) {
      console.log('     ' + t.crystal(line))
    }

    blank()
  } catch (error) {
    spinner.fail(t.rust('Ask failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
