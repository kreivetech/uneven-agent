import chalk from 'chalk'

/**
 * Register global process hooks for error handling and signals.
 */
export function registerErrorHandlers(): void {
  process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason)
    console.error(chalk.red(`\n  ✗ Unexpected error: ${msg}`))
    console.error(chalk.dim('  Run with UNEVEN_DEBUG=1 for full details.'))
    process.exit(1)
  })

  process.on('uncaughtException', (err) => {
    console.error(chalk.red(`\n  ✗ Unexpected error: ${err.message}`))
    console.error(chalk.dim('  Run with UNEVEN_DEBUG=1 for full details.'))
    process.exit(1)
  })

  process.on('SIGINT', () => {
    console.log(chalk.hex('#ff6b35')('\n\n  ◈  Interrupted by user (Ctrl+C)'))
    process.exit(0)
  })
}
