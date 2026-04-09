/**
 * Watch command
 *
 * Spawns the user's dev command and monitors stdout/stderr for errors in
 * real-time. Applies autonomous fixes when autoFix is enabled.
 */

import chalk from 'chalk'
import ora from 'ora'
import { Timoro, TimoroEvent } from '../../index.js'
import { loadConfig, brainLabel } from '../../core/config-loader.js'

export async function watchCommand(command: string): Promise<void> {
  const spinner = ora(`Starting terminal watcher for: ${command}`).start()

  const config = await loadConfig()
  // Override the watch terminal command with the one passed on CLI
  config.watch = { ...config.watch, terminal: command }

  const timoro = new Timoro(config)

  timoro.on('brain-ready', (event: TimoroEvent) => {
    const { provider, model } = event.data as { provider: string; model: string; mode: string }
    spinner.succeed(
      chalk.green(`✓ Watching: ${command}`) +
      chalk.dim(`  brain: ${brainLabel(provider, model)}`)
    )
    console.log(chalk.dim('  Press Ctrl+C to stop\n'))
  })

  timoro.on('error-detected', (event: TimoroEvent) => {
    const e = event.data as any
    console.log(chalk.red(`\n  ✗ Error detected: ${e.message ?? e}`))
    if (e.file) console.log(chalk.dim(`    at ${e.file}:${e.line ?? '?'}`))
  })

  timoro.on('fix-applied', (event: TimoroEvent) => {
    const f = event.data as any
    console.log(chalk.green(`  ✓ Fix applied (${((f.confidence ?? 0) * 100).toFixed(0)}% confidence)`))
    if (f.explanation) console.log(chalk.dim(`    ${f.explanation}`))
  })

  timoro.on('file-changed', (event: TimoroEvent) => {
    const d = event.data as any
    console.log(chalk.dim(`  ~ ${d.path}`))
  })

  try {
    await timoro.init()
    await timoro.watch()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_USE_AFTER_CLOSE') return
    spinner.fail(chalk.red('✗ Watch failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
