/**
 * Start command
 *
 * Start the full Timoro agent
 */

import chalk from 'chalk'
import ora from 'ora'
import { Timoro, TimoroEvent } from '../../index.js'
import { loadConfig, brainLabel } from '../../core/config-loader.js'

export async function startCommand(): Promise<void> {
  const spinner = ora('Starting Timoro...').start()

  try {
    const config = await loadConfig()
    const timoro = new Timoro(config)

    timoro.on('brain-ready', (event: TimoroEvent) => {
      const { provider, model } = event.data as { provider: string; model: string; mode: string }
      spinner.succeed(
        chalk.green('✓ Timoro started') +
        chalk.dim(`  brain: ${brainLabel(provider, model)}`)
      )
    })

    await timoro.init()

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
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
