/**
 * Ask command
 */

import chalk from 'chalk'
import ora from 'ora'
import { Uneven } from '../../index.js'
import { loadConfig } from '../../core/config-loader.js'
import { t, blank } from '../theme.js'

export async function askCommand(
  question: string,
  options: { provider?: string; model?: string } = {}
): Promise<void> {
  const spinner = ora({ text: t.dim('Thinking...'), color: 'blue' }).start()

  try {
    const config = await loadConfig({
      brain: {
        provider: options.provider as any,
        model: options.model ?? "",
      },
    })
    const uneven = new Uneven(config)
    await uneven.init()

    let fullAnswer = ''
    const answer = await uneven.ask(question, (token) => {
      if (spinner.isSpinning) {
        spinner.stop()
        blank()
        console.log(t.dim('  ┌─ Response'))
      }
      process.stdout.write(t.dim('  │  ') + t.crystal(token) + '\n')
      fullAnswer += token
    })

    if (spinner.isSpinning) {
      spinner.stop()
      blank()
      console.log(t.dim('  ┌─ Question'))
      console.log(t.dim('  │  ') + t.accent(question))
      console.log(t.dim('  │'))
      console.log(t.dim('  └─ Answer'))
      blank()
      for (const line of answer.split('\n')) {
        console.log('     ' + t.crystal(line))
      }
    } else {
      console.log(t.dim('  └─ Done'))
    }

    blank()
  } catch (error) {
    if (spinner.isSpinning) spinner.fail(t.rust('Ask failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
