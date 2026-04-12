/**
 * Watch command
 *
 * Spawns the user's dev command and monitors stdout/stderr for errors in
 * real-time. Applies autonomous fixes when autoFix is enabled.
 */

import chalk from 'chalk'
import ora from 'ora'
import { Uneven, UnevenEvent } from '../../index.js'
import { loadConfig, brainLabel } from '../../infrastructure/index.js'
import { acquireLock } from '../../infrastructure/index.js'

export async function watchCommand(
  command: string,
  options: { provider?: string; model?: string } = {}
): Promise<void> {
  const spinner = ora(`Starting terminal watcher for: ${command}`).start()

  const config = await loadConfig()
  if (options.provider) config.brain.provider = options.provider as any
  if (options.model) config.brain.model = options.model
  // Override the watch terminal command with the one passed on CLI
  config.watch = { ...config.watch, terminal: command }

  const uneven = new Uneven(config)

  uneven.on('brain-ready', (event: UnevenEvent) => {
    const { provider, model } = event.data as { provider: string; model: string; mode: string }
    spinner.succeed(
      chalk.green(`✓ Watching: ${command}`) +
      chalk.dim(`  brain: ${brainLabel(provider, model)}`)
    )
    console.log(chalk.dim('  Press Ctrl+C to stop\n'))
  })

  uneven.on('error-detected', (event: UnevenEvent) => {
    const e = event.data as any
    console.log(chalk.red(`\n  ✗ Error detected: ${e.message ?? e}`))
    if (e.file) console.log(chalk.dim(`    at ${e.file}:${e.line ?? '?'}`))
  })

  uneven.on('fix-suggested', (event: UnevenEvent) => {
    const s = event.data as any
    const pct = s?.confidence != null ? `${(s.confidence * 100).toFixed(0)}%` : '?%'
    console.log(chalk.hex('#a8c8ff')(`\n  ⚡ Fix suggested (${pct}): ${s?.explanation ?? ''}`))
  })

  uneven.on('fix-applied', (event: UnevenEvent) => {
    const { suggestion } = (event.data as any) ?? {}
    const pct = suggestion?.confidence != null ? `${(suggestion.confidence * 100).toFixed(0)}%` : '?%'
    console.log(chalk.hex('#00ff8c')(`  ✓ Fix applied (${pct})`))
    if (suggestion?.explanation) console.log(chalk.dim(`    ${suggestion.explanation}`))
  })

  uneven.on('fix-reverted', (event: UnevenEvent) => {
    console.log(chalk.yellow(`  ↩ Fix reverted — tests failed, file restored`))
  })

  uneven.on('file-changed', (event: UnevenEvent) => {
    const d = event.data as any
    console.log(chalk.dim(`  ~ ${d.path}`))
  })

  const releaseLock = await acquireLock('watch')
  try {
    await uneven.init()
    await uneven.watch()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_USE_AFTER_CLOSE') return
    spinner.fail(chalk.red('✗ Watch failed'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  } finally {
    releaseLock()
  }
}
