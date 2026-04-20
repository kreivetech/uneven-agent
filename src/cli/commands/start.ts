/**
 * Start command
 *
 * Start the full Uneven agent
 */

import chalk from 'chalk'
import ora from 'ora'
import { Uneven, UnevenEvent }        from '../../index.js'
import { loadConfig, brainLabel }     from '../../infrastructure/index.js'
import { startRemoteShellServer }     from '../../application/remote-shell/server.js'

export async function startCommand(): Promise<void> {
  const spinner = ora('Starting Uneven...').start()

  try {
    const config = await loadConfig()
    const uneven = new Uneven(config)

    // Start remote shell server in the background when configured.
    if (config.remoteShell) {
      startRemoteShellServer(config.remoteShell)
        .then(()  => spinner.text = 'Starting Uneven...')
        .catch(err => console.error(chalk.yellow(`\n  ⚠ Remote shell failed to start: ${err instanceof Error ? err.message : err}`)))
    }

    uneven.on('brain-ready', (event: UnevenEvent) => {
      const { provider, model } = event.data as { provider: string; model: string; mode: string }
      spinner.succeed(
        chalk.green('✓ Uneven started') +
        chalk.dim(`  brain: ${brainLabel(provider, model)}`)
      )
    })

    await uneven.init()

    // Register event handlers
    uneven.on('error-detected', (event: UnevenEvent) => {
      const e = event.data as any
      console.log(chalk.red(`\n  ✗ Error detected: ${e.message ?? String(e)}`))
      if (e.file) console.log(chalk.dim(`    at ${e.file}:${e.line ?? '?'}`))
    })

    uneven.on('fix-suggested', (event: UnevenEvent) => {
      const s = event.data as any
      const pct = s?.confidence != null ? `${(s.confidence * 100).toFixed(0)}%` : '?%'
      console.log(chalk.hex('#a8c8ff')(`  ⚡ Fix suggested (${pct}): ${s?.explanation ?? ''}`))
    })

    uneven.on('fix-applied', (event: UnevenEvent) => {
      const { suggestion } = (event.data as any) ?? {}
      const pct = suggestion?.confidence != null ? `${(suggestion.confidence * 100).toFixed(0)}%` : '?%'
      console.log(chalk.hex('#00ff8c')(`  ✓ Fix applied (${pct})`))
      if (suggestion?.explanation) console.log(chalk.dim(`    ${suggestion.explanation}`))
    })

    uneven.on('fix-reverted', (event: UnevenEvent) => {
      const { suggestion } = (event.data as any) ?? {}
      console.log(chalk.yellow(`  ↩ Fix reverted — tests failed after applying`))
      if (suggestion?.explanation) console.log(chalk.dim(`    ${suggestion.explanation}`))
    })

    // Start watching
    console.log(chalk.hex('#a8c8ff')('\n  Uneven is watching your project…'))
    console.log(chalk.dim('  Press Ctrl+C to stop\n'))

    await uneven.watch()
  } catch (error) {
    spinner.fail(chalk.red('✗ Failed to start Uneven'))
    console.error(chalk.red(`  ${error instanceof Error ? error.message : String(error)}`))
    process.exit(1)
  }
}
