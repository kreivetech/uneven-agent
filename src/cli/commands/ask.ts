/**
 * Ask command
 */

import chalk from 'chalk'
import ora from 'ora'
import * as path from 'path'
import { Uneven } from '../../index.js'
import { loadConfig, findProjectRoot } from '../../infrastructure/index.js'
import { ResourceGuardian } from '../../domain/index.js'
import { Logger } from '../../infrastructure/index.js'
import { t, blank } from '../theme.js'

export async function askCommand(
  question: string,
  options: { provider?: string; model?: string } = {}
): Promise<void> {
  const spinner = ora({ text: t.dim('Thinking...'), color: 'blue' }).start()
  let guardian: InstanceType<typeof ResourceGuardian> | undefined

  try {
    const root = await findProjectRoot()
    const config = await loadConfig(undefined, root)
    if (options.provider) config.brain.provider = options.provider as any
    if (options.model) config.brain.model = options.model
    const uneven = new Uneven(config, root)
    await uneven.init()

    let guardianLogPath = '.uneven/logs/guardian.md'
    if (!path.isAbsolute(guardianLogPath)) {
      guardianLogPath = path.resolve(root, guardianLogPath)
    }
    guardian = new ResourceGuardian(new Logger(guardianLogPath))

    // Start guardian with a callback to handle safety interrupts
    guardian.start((reason) => {
      if (spinner.isSpinning) {
        const isLocal = config.brain.provider === 'local'
        spinner.warn(t.rust(`Safety interrupt: ${reason}`))
        blank()
        if (isLocal) {
          console.log(t.dim('  Action stopped to prevent system freeze during local inference.'))
        } else {
          console.log(t.dim(`  System is under heavy external load (${config.brain.provider} mode).`))
          console.log(t.dim('  Action stopped to keep your machine responsive.'))
        }
        blank()
      }
    })

    let streamingStarted = false
    const answer = await uneven.ask(question, (token) => {
      if (spinner.isSpinning) {
        spinner.stop()
        blank()
        console.log(t.dim('  ┌─ Response'))
        process.stdout.write(t.dim('  │  '))
        streamingStarted = true
      }
      // Tokens flow inline; handle embedded newlines by repeating the border prefix
      const parts = token.split('\n')
      for (let i = 0; i < parts.length; i++) {
        if (i > 0) process.stdout.write('\n' + t.dim('  │  '))
        process.stdout.write(t.crystal(parts[i]))
      }
    })

    if (streamingStarted) {
      process.stdout.write('\n')
      console.log(t.dim('  └─ Done'))
    } else {
      if (spinner.isSpinning) spinner.stop()
      blank()
      console.log(t.dim('  ┌─ Question'))
      console.log(t.dim('  │  ') + t.accent(question))
      console.log(t.dim('  │'))
      console.log(t.dim('  └─ Answer'))
      blank()
      for (const line of answer.split('\n')) {
        console.log('     ' + t.crystal(line))
      }
    }

    blank()
  } catch (error) {
    if (spinner.isSpinning) spinner.fail(t.rust('Ask failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  } finally {
    guardian?.stop()
  }
}
