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
      const e = event.data as any
      console.log(chalk.red(`\n  ✗ Error detected: ${e.message ?? String(e)}`))
      if (e.file) console.log(chalk.dim(`    at ${e.file}:${e.line ?? '?'}`))
    })

    timoro.on('fix-suggested', (event: TimoroEvent) => {
      const s = event.data as any
      const pct = s?.confidence != null ? `${(s.confidence * 100).toFixed(0)}%` : '?%'
      console.log(chalk.hex('#a8c8ff')(`  ⚡ Fix suggested (${pct}): ${s?.explanation ?? ''}`))
    })

    timoro.on('fix-applied', (event: TimoroEvent) => {
      const { suggestion } = (event.data as any) ?? {}
      const pct = suggestion?.confidence != null ? `${(suggestion.confidence * 100).toFixed(0)}%` : '?%'
      console.log(chalk.hex('#00ff8c')(`  ✓ Fix applied (${pct})`))
      if (suggestion?.explanation) console.log(chalk.dim(`    ${suggestion.explanation}`))
    })

    timoro.on('fix-reverted', (event: TimoroEvent) => {
      const { suggestion } = (event.data as any) ?? {}
      console.log(chalk.yellow(`  ↩ Fix reverted — tests failed after applying`))
      if (suggestion?.explanation) console.log(chalk.dim(`    ${suggestion.explanation}`))
    })

    // Start watching
    console.log(chalk.hex('#a8c8ff')('\n  Timoro is watching your project…'))
    console.log(chalk.dim('  Press Ctrl+C to stop\n'))

    await timoro.watch()
  } catch (error) {
    spinner.fail(chalk.red('✗ Failed to start Timoro'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
