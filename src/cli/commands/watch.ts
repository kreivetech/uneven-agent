/**
 * Watch command
 *
 * Spawns one or more dev commands and monitors stdout/stderr for errors in
 * real-time. Applies autonomous fixes when autoFix is enabled.
 */

import * as path from 'path'
import chalk from 'chalk'
import ora from 'ora'
import { Uneven, UnevenEvent } from '../../index.js'
import { loadConfig, brainLabel, findProjectRoot } from '../../infrastructure/index.js'
import { acquireLock } from '../../infrastructure/index.js'
import type { WatchConfig } from '../../index.js'
import { WebhookNotifier } from '../../application/index.js'

/**
 * Derives a short human-readable label from a shell command string.
 * Used to prefix log output when watching multiple processes simultaneously.
 *
 * Examples:
 *   "npm run dev"        → "dev"
 *   "pnpm run worker"    → "worker"
 *   "yarn start"         → "start"
 *   "python server.py"   → "server.py"
 *   "./scripts/start.sh" → "start.sh"
 */
export function labelFromCommand(cmd: string): string {
  const parts = cmd.trim().split(/\s+/)
  if (parts.length >= 3 && parts[0] === 'npm' && parts[1] === 'run') return parts[2]
  if (parts.length >= 3 && parts[0] === 'pnpm' && parts[1] === 'run') return parts[2]
  if (parts.length >= 2 && parts[0] === 'yarn' &&
      !['add', 'install', 'remove', 'upgrade', 'dlx'].includes(parts[1])) return parts[1]
  return path.basename(parts[parts.length - 1])
}

/**
 * Resolves the final list of commands to watch, applying the following
 * priority: CLI args > config.terminals > config.terminal > default.
 */
export function resolveWatchCommands(cliArgs: string[], config?: WatchConfig): string[] {
  if (cliArgs.length > 0) return cliArgs
  if (config?.terminals && config.terminals.length > 0) return config.terminals
  if (typeof config?.terminal === 'string' && config.terminal) return [config.terminal]
  return ['npm run dev']
}

/**
 * Returns true if the error should be suppressed based on the ignore patterns.
 * Matching is case-insensitive substring against error.message and error.file.
 */
export function shouldIgnoreError(
  error: { message?: string; file?: string },
  patterns: string[]
): boolean {
  if (patterns.length === 0) return false
  const msg  = (error.message ?? '').toLowerCase()
  const file = (error.file ?? '').toLowerCase()
  return patterns.some(p => {
    const lower = p.toLowerCase()
    return msg.includes(lower) || file.includes(lower)
  })
}

export async function watchCommand(
  commands: string[],
  options: { provider?: string; model?: string; ignorePatterns?: string[] } = {}
): Promise<void> {
  const root = await findProjectRoot()
  const config = await loadConfig(undefined, root)
  if (options.provider) config.brain.provider = options.provider as any
  if (options.model) config.brain.model = options.model

  const resolved = resolveWatchCommands(commands, config.watch)
  const isMulti = resolved.length > 1

  // Merge CLI --ignore patterns with any patterns already in config
  const cliPatterns = options.ignorePatterns ?? []
  const configPatterns = config.watch?.ignorePatterns ?? []
  const allIgnorePatterns = [...new Set([...configPatterns, ...cliPatterns])]

  if (isMulti) {
    config.watch = { ...config.watch, terminals: resolved, ignorePatterns: allIgnorePatterns }
  } else {
    config.watch = { ...config.watch, terminal: resolved[0], ignorePatterns: allIgnorePatterns }
  }

  const displayLabel = isMulti
    ? resolved.map(labelFromCommand).join(', ')
    : resolved[0]

  // ── Webhook notifications (Pro) ──────────────────────────────────────────────
  let notifier: WebhookNotifier | null = null
  const webhookUrl = config.notifications?.webhookUrl
  if (webhookUrl) {
    const { license } = await import('../../infrastructure/index.js')
    const isPro = await license.checkPro()
    if (isPro) {
      notifier = new WebhookNotifier(webhookUrl)
      console.log(chalk.dim(`  ◈ Webhook notifications → ${webhookUrl.slice(0, 60)}`))
    } else {
      console.log(chalk.yellow('  ⚠ webhookUrl is configured but requires Uneven Pro — notifications disabled'))
    }
  }

  const spinner = ora(`Starting terminal watcher for: ${displayLabel}`).start()

  const uneven = new Uneven(config, root)

  uneven.on('brain-ready', (event: UnevenEvent) => {
    const { provider, model } = event.data as { provider: string; model: string; mode: string }
    spinner.succeed(
      chalk.green(`✓ Watching ${resolved.length} process${resolved.length > 1 ? 'es' : ''}: ${displayLabel}`) +
      chalk.dim(`  brain: ${brainLabel(provider, model)}`)
    )
    if (isMulti) {
      resolved.forEach((cmd, i) => {
        console.log(chalk.dim(`  [${i + 1}] ${cmd}`))
      })
    }
    console.log(chalk.dim('  Press Ctrl+C to stop\n'))
  })

  uneven.on('error-detected', (event: UnevenEvent) => {
    const e = event.data as any
    const proc = e.process ? chalk.cyan(`[${e.process}] `) : ''
    console.log(chalk.red(`\n  ✗ ${proc}Error detected: ${e.message ?? e}`))
    if (e.file) console.log(chalk.dim(`    at ${e.file}:${e.line ?? '?'}`))
  })

  uneven.on('fix-suggested', (event: UnevenEvent) => {
    const s = event.data as any
    const pct = s?.confidence != null ? `${(s.confidence * 100).toFixed(0)}%` : '?%'
    const proc = s?.process ? chalk.cyan(`[${s.process}] `) : ''
    console.log(chalk.hex('#a8c8ff')(`\n  ⚡ ${proc}Fix suggested (${pct}): ${s?.explanation ?? ''}`))
  })

  uneven.on('fix-applied', (event: UnevenEvent) => {
    const { suggestion } = (event.data as any) ?? {}
    const pct = suggestion?.confidence != null ? `${(suggestion.confidence * 100).toFixed(0)}%` : '?%'
    const proc = suggestion?.process ? chalk.cyan(`[${suggestion.process}] `) : ''
    console.log(chalk.hex('#00ff8c')(`  ✓ ${proc}Fix applied (${pct})`))
    if (suggestion?.explanation) console.log(chalk.dim(`    ${suggestion.explanation}`))
  })

  uneven.on('fix-reverted', (event: UnevenEvent) => {
    console.log(chalk.yellow(`  ↩ Fix reverted — tests failed, file restored`))
  })

  // ── Webhook listeners ───────────────────────────────────────────────────────
  if (notifier) {
    uneven.on('error-detected', (event: UnevenEvent) => {
      const e = event.data as any
      notifier!.notify({
        type: 'error',
        errorMessage: e.message ?? String(e),
        file: e.file,
        line: e.line,
        processLabel: e.process,
      }).catch(() => { /* silent — never crash the watch session */ })
    })

    uneven.on('fix-applied', (event: UnevenEvent) => {
      const { suggestion } = (event.data as any) ?? {}
      if (suggestion) {
        notifier!.notify({
          type: 'fix',
          errorMessage: suggestion.message ?? suggestion.explanation ?? '',
          file: suggestion.file,
          line: suggestion.line,
          processLabel: suggestion.process,
          fixApplied: suggestion.explanation,
        }).catch(() => { /* silent */ })
      }
    })
  }

  uneven.on('file-changed', (event: UnevenEvent) => {
    const d = event.data as any
    console.log(chalk.dim(`  ~ ${d.path}`))
  })

  const releaseLock = await acquireLock('watch', root)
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
