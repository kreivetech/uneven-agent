/**
 * Watch command
 *
 * Spawns the user's dev command and monitors stdout/stderr for errors in
 * real-time. Applies autonomous fixes when autoFix is enabled.
 */

import chalk from 'chalk'
import ora from 'ora'
import { Timoro, TimoroConfig, TimoroEvent } from '../../index.js'

export async function watchCommand(command: string): Promise<void> {
  const spinner = ora(`Starting terminal watcher for: ${command}`).start()

  const config: TimoroConfig = {
    brain:    { provider: 'local', model: 'llama-3.2-1b-q8', temperature: 0.3, maxTokens: 512 },
    knowledge: { dirs: ['./src'], files: [], urls: [] },
    watch:    { terminal: command, autoFix: true, confirmBeforeFix: false, dirs: ['./src'] },
    log:      { path: './.timoro/log.md' },
  }

  const timoro = new Timoro(config)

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
    spinner.succeed(chalk.green(`✓ Watching: ${command}`))
    console.log(chalk.dim('  Press Ctrl+C to stop\n'))
    await timoro.watch()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_USE_AFTER_CLOSE') return
    spinner.fail(chalk.red('✗ Watch failed'))
    throw error
  }
}
