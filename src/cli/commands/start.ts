import chalk from 'chalk'
import ora from 'ora'
import { Uneven, UnevenEvent }        from '../../index.js'
import { loadConfig, brainLabel, findProjectRoot }     from '../../infrastructure/index.js'
import { startRemoteShellServer }     from '../../application/remote-shell/server.js'
import { handleCommandError } from '../errors.js'
import { sanitizeEngineError } from '../../infrastructure/utils/llm-error.js'

export async function startCommand(): Promise<void> {
  const root = await findProjectRoot()
  const spinner = ora('Starting Uneven...').start()

  try {
    const config = await loadConfig(undefined, root, 'start')
    const uneven = new Uneven(config)

    // Start remote shell server in the background when configured.
    if (config.remoteShell) {
      startRemoteShellServer(config.remoteShell)
        .then(()  => spinner.text = 'Starting Uneven...')
        .catch(err => {
          const msg = sanitizeEngineError(err)
          console.error(chalk.yellow(`\n  [UE-01000008] ⚠ Remote shell failed to start: ${msg}`))
        })
    }

    uneven.on('brain-ready', (event: UnevenEvent) => {
      const { provider, model } = event.data as { provider: string; model: string; mode: string }
      spinner.succeed(
        chalk.green('✓ Uneven started') +
        chalk.dim(`  brain: ${brainLabel(provider, model)}`)
      )
    })

    await uneven.init()

    uneven.on('error-detected', (event: UnevenEvent) => {
      const e = event.data as any
      const sanitized = sanitizeEngineError(e)
      console.log(chalk.red(`\n  ✗ Error detected: ${sanitized}`))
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

    console.log(chalk.hex('#a8c8ff')('\n  Uneven is watching your project…'))
    console.log(chalk.dim('  Press Ctrl+C to stop\n'))

    process.on('SIGINT', async () => {
      await uneven.stop()
      process.exit(0)
    })

    await uneven.watch()
  } catch (error) {
    if (spinner.isSpinning) spinner.stop()
    handleCommandError(error, 'Failed to start Uneven')
  }
}
