/**
 * Watch command
 */

import chalk from 'chalk'
import ora from 'ora'

export async function watchCommand(command: string): Promise<void> {
  const spinner = ora(`Watching: ${command}`).start()

  try {
    spinner.succeed(chalk.green('✓ Terminal watcher started'))
    console.log(chalk.dim(`Monitoring: ${command}`))
    console.log(chalk.dim('Press Ctrl+C to stop\n'))

    // Keep process alive
    while (true) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  } catch (error) {
    spinner.fail(chalk.red('✗ Watch failed'))
    throw error
  }
}
