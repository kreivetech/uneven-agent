import chalk from 'chalk'
import { sanitizeEngineError } from '../infrastructure/utils/llm-error.js'

/**
 * Register global process hooks for error handling and signals.
 */
export function registerErrorHandlers(): void {
  const isInterrupt = (err: any) => {
    const msg = String(err?.message ?? err).toLowerCase()
    return msg.includes('aborted') || msg.includes('interrupted')
  }

  process.on('unhandledRejection', (reason) => {
    if (isInterrupt(reason)) process.exit(0)
    
    const msg = sanitizeEngineError(reason)
    console.error(chalk.red(`\n  ✗ Unexpected error: ${msg}`))
    console.error(chalk.dim('  Run with UNEVEN_DEBUG=1 for full details.'))
    process.exit(1)
  })

  process.on('uncaughtException', (err) => {
    if (isInterrupt(err)) process.exit(0)

    const msg = sanitizeEngineError(err)
    console.error(chalk.red(`\n  ✗ Unexpected error: ${msg}`))
    console.error(chalk.dim('  Run with UNEVEN_DEBUG=1 for full details.'))
    process.exit(1)
  })

  process.on('SIGINT', () => {
    process.stdout.write('\n')
    process.exit(0)
  })
}

/**
 * handleCommandError — Shared helper for CLI command try/catch blocks.
 * Sanitizes the error and exits with code 1.
 */
export function handleCommandError(error: unknown, label: string = 'Command failed'): never {
  const raw = String((error as any)?.message ?? error).toLowerCase()
  if (raw.includes('aborted') || raw.includes('interrupted')) {
    process.stdout.write(chalk.dim('\n  Action cancelled.\n'))
    process.exit(0)
  }

  const msg = sanitizeEngineError(error)
  console.error(chalk.red(`\n  ✗ ${label}: ${msg}`))
  console.error(chalk.dim('    Run with UNEVEN_DEBUG=1 for full details.'))
  process.exit(1)
}
