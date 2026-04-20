#!/usr/bin/env node
import 'dotenv/config'

/**
 * Uneven CLI
 */

import { Command } from 'commander'
import chalk from 'chalk'
import { readFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))

const pkg = JSON.parse(
  readFileSync(join(__dirname, '../../package.json'), 'utf-8')
)

// ─── Global error handling ────────────────────────────────────────────────────
// Prevents raw Node.js stack traces from leaking to the user on unexpected errors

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

// ─── Program ──────────────────────────────────────────────────────────────────

const program = new Command()

// Disable default help — we provide our own
program
  .name('uneven-ai')
  .description('Autonomous local development agent')
  .version(pkg.version, '-v, --version', 'Show version')
  .helpOption(false)                  // disable Commander's -h/--help
  .addHelpCommand(false)              // disable "help [command]" subcommand
  .option('--autofix <boolean>', 'Enable or disable auto-fix for the current session')


// ─── Init ─────────────────────────────────────────────────────────────────────
program
  .command('init')
  .description('Set up Uneven in the current project')
  .action(async () => {
    const { initCommand } = await import('./commands/init.js')
    await initCommand()
  })

// ─── Info ─────────────────────────────────────────────────────────────────────
program
  .command('info')
  .description('Show system diagnostics (version, GPU status, hardware acceleration)')
  .action(async () => {
    const { infoAction } = await import('./commands/info.js')
    await infoAction()
  })

// ─── Start ────────────────────────────────────────────────────────────────────
program
  .command('start')
  .description('Start the full Uneven agent (terminal watcher + security)')
  .action(async () => {
    const { startCommand } = await import('./commands/start.js')
    await startCommand()
  })

// ─── Watch ────────────────────────────────────────────────────────────────────
program
  .command('watch [commands...]')
  .description('Watch one or more terminal processes for errors and fix them automatically')
  .option('--ignore <pattern>', 'Suppress errors matching this pattern (repeatable, case-insensitive)',
    (val: string, prev: string[]) => [...prev, val], [] as string[])
  .option('--provider <name>', 'AI provider (local, openai, claude, gemini, ollama)')
  .option('--model <name>', 'AI model name')
  .action(async (commands: string[], options) => {
    const { watchCommand } = await import('./commands/watch.js')
    await watchCommand(commands, {
      provider: options.provider,
      model: options.model,
      ignorePatterns: options.ignore,
    })
  })

// ─── Index ────────────────────────────────────────────────────────────────────
program
  .command('index')
  .description('Read your project files, docs and database into Uneven\'s memory')
  .option('-d, --dir <path>', 'Directory to index (overrides config)')
  .option('--full', 'Force full re-index (ignore incremental state)')
  .option('--dry-run', 'Preview files and cost estimate without indexing')
  .option('--skip-large', 'Skip large files without prompting (CI-friendly)')
  .option('--max-file-size <mb>', 'Per-file size limit in MB (default: 2)', parseFloat)
  .action(async (options: {
    dir?: string
    full?: boolean
    dryRun?: boolean
    skipLarge?: boolean
    maxFileSize?: number
  }) => {
    const { indexCommand } = await import('./commands/index.js')
    await indexCommand({
      dir:           options.dir,
      full:          options.full,
      dryRun:        options.dryRun,
      skipLarge:     options.skipLarge,
      maxFileSizeMb: options.maxFileSize,
    })
  })

// ─── Chat ─────────────────────────────────────────────────────────────────────
program
  .command('chat')
  .description('Start an interactive multi-turn conversation with Uneven (history kept in session)')
  .option('--provider <name>', 'AI provider (local, openai, claude, gemini, ollama)')
  .option('--model <name>', 'AI model name')
  .action(async (options) => {
    const { chatCommand } = await import('./commands/chat.js')
    await chatCommand({ provider: options.provider, model: options.model })
  })

// ─── Ask ──────────────────────────────────────────────────────────────────────
program
  .command('ask <question>')
  .description('Ask anything about your project in plain English')
  .option('--provider <name>', 'AI provider (local, openai, claude, gemini, ollama)')
  .option('--model <name>', 'AI model name')
  .action(async (question, options) => {
    const { askCommand } = await import('./commands/ask.js')
    await askCommand(question, { provider: options.provider, model: options.model })
  })

// ─── Docs ─────────────────────────────────────────────────────────────────────
program
  .command('docs <file> [symbol]')
  .description('Generate API documentation for a file or specific symbol via LLM')
  .option('--format <fmt>', 'Output format: md (default) or jsdoc', 'md')
  .option('--out <path>', 'Save output to this file instead of printing to stdout')
  .option('--provider <name>', 'AI provider (local, openai, claude, gemini, ollama)')
  .option('--model <name>', 'AI model name')
  .action(async (file: string, symbol: string | undefined, options) => {
    const { docsCommand } = await import('./commands/docs.js')
    await docsCommand(file, symbol ?? '', {
      format:   options.format,
      out:      options.out,
      provider: options.provider,
      model:    options.model,
    })
  })

// ─── Explain ──────────────────────────────────────────────────────────────────
program
  .command('explain <file> [focus]')
  .description('Explain a source file — optionally focus on a specific topic or question')
  .option('--provider <name>', 'AI provider (local, openai, claude, gemini, ollama)')
  .option('--model <name>', 'AI model name')
  .action(async (file: string, focus: string | undefined, options) => {
    const { explainCommand } = await import('./commands/explain.js')
    await explainCommand(file, focus ?? '', { provider: options.provider, model: options.model })
  })

// ─── Askf ─────────────────────────────────────────────────────────────────────
program
  .command('askf <task>')
  .description('Ask Uneven to create or edit files based on a task description')
  .option('--provider <name>', 'AI provider (local, openai, claude, gemini, ollama)')
  .option('--model <name>', 'AI model name')
  .action(async (question, options) => {
    const { askfCommand } = await import('./commands/askf.js')
    await askfCommand(question, { provider: options.provider, model: options.model })
  })

// ─── Analyze ──────────────────────────────────────────────────────────────────
program
  .command('analyze')
  .description('Connect to your database and analyze data in plain English — exports to Excel or interactive dashboard')
  .option('--db <url>', 'Database URL (or set DATABASE_URL env var)')
  .option('--package-exe', 'Bundle dashboards as portable Windows .exe files')
  .action(async (options) => {
    const { analyzeCommand } = await import('./commands/analyze.js')
    await analyzeCommand({ db: options.db, packageExe: options.packageExe })
  })

// ─── Review ───────────────────────────────────────────────────────────────────
program
  .command('review')
  .description('AI code review over a git diff (Pro)')
  .option('--from <ref>', 'Review changes from <ref> to HEAD (e.g. HEAD~3, main)')
  .option('--commit <hash>', 'Review a specific commit')
  .option('--staged', 'Review only staged changes')
  .option('-r, --report', 'Save review as Markdown in uneven-reports/reviews/')
  .option('--context <text>', 'Extra context for the reviewer (PR description, ticket, etc.)')
  .option('--provider <name>', 'AI provider (local, openai, claude, gemini, ollama)')
  .option('--model <name>', 'AI model name')
  .action(async (options) => {
    const { reviewCommand } = await import('./commands/review.js')
    await reviewCommand({
      from:     options.from,
      commit:   options.commit,
      staged:   options.staged,
      report:   options.report,
      context:  options.context,
      provider: options.provider,
      model:    options.model,
    })
  })

// ─── Pentest ──────────────────────────────────────────────────────────────────
program
  .command('pentest')
  .description('Scan your source code for security vulnerabilities (OWASP, CVEs, secrets)')
  .option('-m, --mode <mode>', 'static: code analysis only | active: sends probes to live targets', 'static')
  .option('-r, --report [format]', 'Generate security report (md, html, both)', false)
  .option('--declare-scope', 'Declare authorized targets before active testing')
  .action(async (options) => {
    const { pentestCommand } = await import('./commands/pentest.js')
    await pentestCommand(options.mode, { report: options.report, declareScope: options.declareScope })
  })

// ─── Scan ─────────────────────────────────────────────────────────────────────
program
  .command('scan')
  .description('Detect malicious code patterns and compromised npm packages in your project')
  .option('-d, --dir <path>', 'Directory to scan', './src')
  .option('-r, --report', 'Generate HTML + Markdown report in uneven-reports/')
  .option('--json', 'Output findings as JSON (for CI integration)')
  .action(async (options) => {
    const { scanCommand } = await import('./commands/scan.js')
    await scanCommand({ dir: options.dir, report: options.report, json: options.json })
  })

// ─── Test ─────────────────────────────────────────────────────────────────────
program
  .command('test')
  .description('Run your project\'s tests (auto-detects Jest, Vitest, Pytest, Cargo, Go test…)')
  .option('-f, --file <path>', 'Run only tests related to this file')
  .action(async (options: { file?: string }) => {
    const { testCommand } = await import('./commands/test-cmd.js')
    await testCommand(options)
  })

// ─── Undo ─────────────────────────────────────────────────────────────────────
program
  .command('undo')
  .description('Undo the last fix Uneven applied to your code')
  .option('-c, --commit <hash>', 'Undo a specific fix by commit hash')
  .option('-l, --list', 'List recent Uneven fix commits')
  .action(async (options: { commit?: string; list?: boolean }) => {
    const { undoCommand } = await import('./commands/undo.js')
    await undoCommand(options)
  })

// ─── Restore ──────────────────────────────────────────────────────────────────
program
  .command('restore')
  .description('Restore a file to its state before Uneven touched it')
  .option('-f, --file <path>', 'File to restore (uses latest snapshot)')
  .option('-i, --id <id>', 'Restore a specific snapshot by ID')
  .option('-l, --list', 'List all available snapshots')
  .action(async (options: { file?: string; id?: string; list?: boolean }) => {
    const { restoreCommand } = await import('./commands/restore.js')
    await restoreCommand(options)
  })

// ─── Diff ─────────────────────────────────────────────────────────────────────
program
  .command('diff')
  .description('Review and apply pending fix suggestions (autoFix=false mode)')

  .option('--apply <id>', 'Apply a pending diff by ID prefix')
  .option('--reject <id>', 'Reject a pending diff by ID prefix')
  .option('--clear', 'Clear all resolved (applied/rejected) diffs')
  .action(async (options: { apply?: string; reject?: string; clear?: boolean }) => {
    const { diffCommand } = await import('./commands/diff.js')
    await diffCommand(options)
  })

// ─── CI ───────────────────────────────────────────────────────────────────────
program
  .command('ci')
  .description('Run the full CI pipeline: typecheck → security scan → tests')
  .option('-d, --dir <path>', 'Directory to scan', './src')
  .option('--skip-security', 'Skip the security scan step')
  .option('--skip-tests', 'Skip the test suite step')
  .option('--strict-security', 'Fail on medium severity findings (default: critical/high only)')
  .option('-o, --output <path>', 'Write JSON summary to this path')
  .option('--github', 'Emit GitHub Actions step summary')
  .action(async (options) => {
    const { ciCommand } = await import('./commands/ci.js')
    await ciCommand({
      dir: options.dir,
      skipSecurity: options.skipSecurity,
      skipTests: options.skipTests,
      strictSecurity: options.strictSecurity,
      output: options.output,
      github: options.github,
    })
  })

// ─── Remote Shell ─────────────────────────────────────────────────────────────
program
  .command('remote-shell')
  .description('Start a local HTTP/HTTPS server so bots and external tools can send commands to Uneven')
  .action(async () => {
    const { remoteShellCommand } = await import('./commands/remote-shell.js')
    await remoteShellCommand()
  })

// ─── Log ──────────────────────────────────────────────────────────────────────
program
  .command('log')
  .description('Show what Uneven has been doing in this project')
  .action(async () => {
    const { logCommand } = await import('./commands/log.js')
    await logCommand()
  })

// ─── Reset ────────────────────────────────────────────────────────────────────
program
  .command('reset')
  .description('Clear Uneven\'s memory and start fresh (re-index required after)')
  .action(async () => {
    const { resetCommand } = await import('./commands/reset.js')
    await resetCommand()
  })

// ─── License ──────────────────────────────────────────────────────────────────
const licenseCmd = program
  .command('license')
  .description('Manage your Uneven Pro license')

licenseCmd
  .command('activate <key>')
  .description('Activate a license key on this machine')
  .action(async (key: string) => {
    const { licenseActivateCommand } = await import('./commands/license.js')
    await licenseActivateCommand(key)
  })

licenseCmd
  .command('status')
  .description('Show current license and active features')
  .action(async () => {
    const { licenseStatusCommand } = await import('./commands/license.js')
    await licenseStatusCommand()
  })

licenseCmd
  .command('deactivate')
  .description('Remove the license from this machine')
  .action(async () => {
    const { licenseDeactivateCommand } = await import('./commands/license.js')
    await licenseDeactivateCommand()
  })

// ─── Custom help ──────────────────────────────────────────────────────────────
program
  .option('-h, --help', 'Show this help')

// ─── Parse ────────────────────────────────────────────────────────────────────
program.parse(process.argv)

const opts = program.opts()

// Handle global --autofix flag
if (opts.autofix !== undefined) {
  const { SessionManager } = await import('../domain/entities/session/index.js')
  const session = new SessionManager()
  const val = opts.autofix === 'true' || opts.autofix === '1' || opts.autofix === 'yes'
  session.updateAutoFix(val)
  console.log(chalk.green(`✓ Auto-fix ${val ? 'enabled' : 'disabled'} for current session`))
  
  // If no other command was passed, exit after setting the flag
  if (process.argv.slice(2).filter(a => !a.startsWith('--autofix')).length === 0) {
    process.exit(0)
  }
}

const hasCommand = process.argv.slice(2).some(a => !a.startsWith('-'))

// opts.help is either true (flag passed) or undefined (not passed) — never
// false — so the previous third condition (!hasCommand && opts.help !== false)
// was always equivalent to !hasCommand, duplicating the second condition.
if (opts.help) {
  printHelp()
} else if (!hasCommand) {
  // No subcommand → open interactive shell mode
  const { shellCommand } = await import('./commands/shell.js')
  await shellCommand()
}

// ─── Help ─────────────────────────────────────────────────────────────────────

function printHelp(): void {
  const v = pkg.version

  const A = (s: string) => chalk.hex('#a8c8ff')(s)   // ice blue  — accent
  const B = (s: string) => chalk.hex('#e8edf5')(s)   // near-white — bright
  const D = (s: string) => chalk.hex('#6b7a96')(s)   // muted grey — dim
  const G = (s: string) => chalk.hex('#00ff8c')(s)   // neon green — success
  const O = (s: string) => chalk.hex('#ff6b35')(s)   // orange     — warning/pro

  const w = (cmd: string, desc: string): string =>
    `  ${A(cmd.padEnd(34))}${D(desc)}`

  console.log('')
  console.log(A('  ┌─────────────────────────────────────────────────┐'))
  console.log(A('  │') + B('  ◈  U N E V E N') + D(`  v${v}`) + ' '.repeat(Math.max(0, 28 - v.length)) + A('│'))
  console.log(A('  │') + D('  Autonomous local development agent             ') + A('│'))
  console.log(A('  └─────────────────────────────────────────────────┘'))
  console.log('')

  // What is Uneven — one paragraph for any reader
  console.log(B('  What is Uneven?'))
  console.log('')
  console.log(D('  Uneven sits inside your project and works as an invisible co-developer.'))
  console.log(D('  It reads your code, watches your terminal, catches errors as they happen,'))
  console.log(D('  suggests (and optionally applies) fixes, answers questions about your'))
  console.log(D('  project in plain English, scans for security issues, and helps you explore'))
  console.log(D('  your database — all running locally on your machine, no data sent out.'))
  console.log('')

  // Quick start
  console.log(B('  Quick start — three commands to get going:'))
  console.log('')
  console.log(`  ${G('1.')} ${A('uneven init')}      ${D('→ creates uneven.config.ts in your project')}`)
  console.log(`  ${G('2.')} ${A('uneven index')}     ${D('→ Uneven reads and learns your codebase')}`)
  console.log(`  ${G('3.')} ${A('uneven watch')}     ${D('→ Uneven runs your dev server and fixes errors live')}`)
  console.log('')

  // Command groups
  section('Setup')
  console.log(w('init', 'Create the config file and choose your AI brain'))
  console.log(w('info', 'Show system diagnostics and GPU status'))
  console.log(w('license activate <key>', 'Activate a Pro license key'))
  console.log(w('license status', 'Show which features are active'))

  section('Agent & watching')
  console.log(w('watch [-c <cmd>]', 'Run your dev server — Uneven catches and fixes errors'))
  console.log(w('start', 'Same as watch, plus runs security analysis in parallel'))

  section('Knowledge & questions')
  console.log(w('index [--dry-run]', 'Index your project files, docs and database'))
  console.log(w('chat', 'Interactive multi-turn conversation with Uneven'))
  console.log(w('ask "<question>"', 'Ask anything about the project in plain English'))
  console.log(w('explain <file> [focus]', 'Explain a source file (optional specific topic)'))
  console.log(w('docs <file> [symbol]', 'Generate API docs — Markdown or JSDoc (--format md|jsdoc)'))
  console.log(w('askf "<task>"', 'Ask Uneven to create or edit files for a given task'))

  section('Data analysis  ' + O('◈ Pro'))
  console.log(w('analyze --db <url>', 'Query your database in plain English → Excel / Dashboard'))

  section('Security')
  console.log(w('pentest [-m static|active]', 'Scan code for OWASP flaws, CVEs and leaked secrets'))
  console.log(w('scan [-d <dir>]', 'Detect malicious patterns and compromised npm packages'))

  section('Dev tools')
  console.log(w('test [-f <file>]', 'Run your tests — auto-detects Jest, Vitest, Pytest…'))
  console.log(w('ci', 'Full CI pipeline: typecheck → security → tests'))
  console.log(w('remote-shell', 'Expose a local HTTP/HTTPS endpoint for bots and external tools'))
  console.log(w('undo', 'Undo the last fix Uneven applied'))
  console.log(w('restore -f <file>', 'Restore a file to before Uneven changed it'))
  console.log(w('log', 'Show the activity log'))
  console.log(w('reset', 'Clear memory and start fresh'))

  section('Global options')
  console.log(w('-v, --version', 'Show version'))
  console.log(w('-h, --help', 'Show this help'))
  console.log('')

  // Footer hint
  console.log(D('  Run') + ' ' + A('uneven <command> --help') + D(' for full options of any command.'))
  console.log(D('  Docs: ') + A('https://uneven.dev/docs'))
  console.log('')
  console.log(D('  ◈  Dica: rode ') + A('uneven-ai') + D(' sem argumentos para o modo interativo em linguagem natural.'))
  console.log('')

  process.exit(0)
}

function section(title: string): void {
  const D = (s: string) => chalk.hex('#6b7a96')(s)
  const A = (s: string) => chalk.hex('#a8c8ff')(s)
  console.log('')
  console.log(D('  ── ') + A(title) + ' ' + D('─'.repeat(Math.max(0, 44 - title.length))))
}
