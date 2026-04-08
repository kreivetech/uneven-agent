/**
 * Start command
 *
 * Start the full Timoro agent
 */

import chalk from 'chalk'
import ora from 'ora'
import { Timoro, TimoroConfig, TimoroEvent } from '../../index.js'

export async function startCommand(): Promise<void> {
  const spinner = ora('Starting Timoro...').start()

  try {
    const config: TimoroConfig = {
      brain: { provider: 'local', model: 'llama3.2' },
      knowledge: { dirs: ['./src'] },
      watch: { terminal: 'npm run dev' },
      log: { path: './.timoro/log.md' },
    }

    const timoro = new Timoro(config)
    await timoro.init()
    spinner.succeed(chalk.green('✓ Timoro started'))

    // Register event handlers
    timoro.on('error-detected', (event: TimoroEvent) => {
      console.log(chalk.red(`Error detected: ${JSON.stringify(event.data)}`))
    })

    timoro.on('fix-applied', (event: TimoroEvent) => {
      console.log(chalk.green(`Fix applied: ${JSON.stringify(event.data)}`))
    })

    // Start watching
    console.log(chalk.blue('\nTimoro is now watching your project...'))
    console.log(chalk.dim('Press Ctrl+C to stop\n'))

    await timoro.watch()
  } catch (error) {
    spinner.fail(chalk.red('✗ Failed to start Timoro'))
    throw error
  }
}
