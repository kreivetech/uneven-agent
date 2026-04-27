/**
 * Index command — with pre-scan preview and cost/time estimate
 */

import chalk from 'chalk'
import * as readline from 'readline/promises'
import { Uneven } from '../../index.js'
import { loadConfig, findProjectRoot } from '../../infrastructure/index.js'
import {
  formatBytes,
  formatDuration,
  formatUsd,
  DEFAULT_MAX_FILE_BYTES,
  HARD_SKIP_BYTES,
  type IndexPlan,
} from '../../domain/index.js'
import { acquireLock } from '../../infrastructure/index.js'

export interface IndexOptions {
  dir?:         string
  full?:        boolean
  dryRun?:      boolean
  maxFileSizeMb?: number
  skipLarge?:   boolean
}

export async function indexCommand(options: IndexOptions = {}): Promise<void> {
  const root = await findProjectRoot()
  
  const maxFileBytes = options.maxFileSizeMb
    ? options.maxFileSizeMb * 1024 * 1024
    : DEFAULT_MAX_FILE_BYTES

  const dirs = options.dir ? [options.dir] : undefined

  const config = await loadConfig(undefined, root)
  if (dirs) config.knowledge = { ...config.knowledge, dirs }

  if (options.full) {
    const { IncrementalIndex } = await import('../../application/index.js')
    new IncrementalIndex(root).clear()
    console.log(chalk.dim('  Full re-index: incremental state cleared\n'))
  }

  const uneven = new Uneven(config, root)
  await uneven.init()

  const releaseLock = await acquireLock('index', root)

  try {
    // ── Pre-scan ───────────────────────────────────────────────────────────────
    process.stdout.write(chalk.dim('  Scanning files…'))
    const plan = await uneven.planIndex(maxFileBytes)
    process.stdout.write('\n\n')

    printPlan(plan, maxFileBytes)

    // ── Dry-run: stop here ──────────────────────────────────────────────────────
    if (options.dryRun) {
      console.log(chalk.hex('#a8c8ff')('  Dry run — nothing indexed.\n'))
      return
    }

    // ── If no files to index, bail early ───────────────────────────────────────
    if (plan.totalFiles === 0 && plan.hardSkipFiles.length === 0) {
      console.log(chalk.dim('  Nothing to index.\n'))
      return
    }

    // ── Prompt user ─────────────────────────────────────────────────────────────
    const skipPaths = new Set<string>()

    // Hard-skip files are always excluded — inform the user
    for (const f of plan.hardSkipFiles) {
      skipPaths.add(f.filePath)
    }

    let proceed = true

    if (process.stdin.isTTY) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
      try {
        // If API provider with non-trivial cost, always ask
        const needsConfirm = !plan.isFree || plan.largeFiles.length > 0

        if (needsConfirm) {
          const choices = plan.largeFiles.length > 0
            ? '[Y]es  [S]kip large files  [C]ancel'
            : '[Y]es  [C]ancel'

          const answer = (await rl.question(
            chalk.hex('#a8c8ff')(`  Proceed? ${choices} > `)
          )).trim().toUpperCase()

          if (answer === 'C' || answer === 'CANCEL') {
            console.log(chalk.dim('  Cancelled.\n'))
            proceed = false
          } else if ((answer === 'S' || answer === 'SKIP') && plan.largeFiles.length > 0) {
            for (const f of plan.largeFiles) skipPaths.add(f.filePath)
            const saved = plan.largeFiles.reduce((s, f) => s + f.estimatedChunks, 0)
            console.log(
              chalk.dim(`  Skipping ${plan.largeFiles.length} large file(s) — saves ~${saved} chunks\n`)
            )
          }
        }
      } finally {
        rl.close()
      }
    } else if (options.skipLarge) {
      // Non-interactive CI: --skip-large flag auto-skips
      for (const f of plan.largeFiles) skipPaths.add(f.filePath)
    }

    if (!proceed) return

    // ── Index ───────────────────────────────────────────────────────────────────
    console.log(chalk.dim('  Indexing…'))

    let warnings = 0

    uneven.on('warning', () => { warnings++ })

    try {
      await uneven.index(skipPaths)

      console.log(chalk.hex('#00ff8c')('\n  ✓ Knowledge base indexed successfully'))
      if (warnings > 0) {
        console.log(chalk.yellow(`  ⚠  ${warnings} file(s) had warnings — check .uneven/log.md`))
      }
      console.log(chalk.dim('  Your project is ready for querying\n'))
    } catch (error) {
      console.error(chalk.red(`\n  ✗ Indexing failed: ${error instanceof Error ? error.message : String(error)}`))
      throw error
    }
  } finally {
    releaseLock()
  }
}

// ─── Preview printer ──────────────────────────────────────────────────────────

function printPlan(plan: IndexPlan, maxFileBytes: number): void {
  // Header
  console.log(chalk.hex('#a8c8ff')('  ┌─────────────────────────────────────────────┐'))
  console.log(
    chalk.hex('#a8c8ff')('  │') +
    chalk.hex('#e8edf5').bold('  ◈ Index Preview                             ') +
    chalk.hex('#a8c8ff')('│')
  )
  console.log(chalk.hex('#a8c8ff')('  └─────────────────────────────────────────────┘'))
  console.log('')

  // Brain info
  const providerLabel: Record<string, string> = {
    local: 'Local (Candle)',
    ollama: 'Ollama',
    openai: 'OpenAI',
    claude: 'Claude (Anthropic)',
    gemini: 'Gemini (Google)',
  }
  console.log(
    chalk.dim('  Brain : ') +
    chalk.hex('#e8edf5')(`${providerLabel[plan.provider] ?? plan.provider}`) +
    chalk.dim(` / ${plan.model}`)
  )
  console.log('')

  // Stats
  console.log(chalk.dim('  Files to index  : ') + chalk.white(String(plan.totalFiles)))
  console.log(chalk.dim('  Estimated chunks: ') + chalk.white(plan.totalChunks.toLocaleString()))
  console.log(
    chalk.dim('  Estimated time  : ') +
    chalk.white(formatDuration(plan.estimatedSecs))
  )

  if (plan.isFree) {
    console.log(chalk.dim('  Estimated cost  : ') + chalk.hex('#00ff8c')('free  (local/Ollama)'))
  } else {
    const costColor = plan.estimatedUsd < 0.01 ? '#00ff8c'
      : plan.estimatedUsd < 0.10 ? '#a8c8ff'
      : plan.estimatedUsd < 1.00 ? '#ffcc00'
      : '#ff6b35'

    console.log(
      chalk.dim('  Estimated cost  : ') +
      chalk.hex(costColor)(formatUsd(plan.estimatedUsd)) +
      chalk.dim(` (${(plan.totalTokens / 1000).toFixed(1)}K tokens × ${plan.provider}/${plan.model})`)
    )
  }

  // Hard-skip warning
  if (plan.hardSkipFiles.length > 0) {
    console.log('')
    console.log(chalk.red(`  ✗ ${plan.hardSkipFiles.length} file(s) exceed ${formatBytes(HARD_SKIP_BYTES)} — always skipped:`))
    for (const f of plan.hardSkipFiles.slice(0, 5)) {
      console.log(chalk.dim(`      ${formatBytes(f.sizeBytes).padStart(8)}  ${f.filePath}`))
    }
    if (plan.hardSkipFiles.length > 5) {
      console.log(chalk.dim(`      … and ${plan.hardSkipFiles.length - 5} more`))
    }
  }

  // Large file warning
  if (plan.largeFiles.length > 0) {
    console.log('')
    console.log(
      chalk.yellow(`  ⚠  ${plan.largeFiles.length} large file(s) above ${formatBytes(maxFileBytes)}:`)
    )
    for (const f of plan.largeFiles.slice(0, 8)) {
      console.log(
        chalk.dim(`      ${formatBytes(f.sizeBytes).padStart(8)}  ~${f.estimatedChunks} chunks  `) +
        chalk.hex('#e8edf5')(f.filePath)
      )
    }
    if (plan.largeFiles.length > 8) {
      console.log(chalk.dim(`      … and ${plan.largeFiles.length - 8} more`))
    }
  }

  console.log('')
}
