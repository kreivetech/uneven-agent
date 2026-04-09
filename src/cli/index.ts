#!/usr/bin/env node

/**
 * Timoro CLI
 *
 * Command-line interface for Timoro
 */

import { Command } from 'commander'
import { readFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))

const pkg = JSON.parse(
  readFileSync(join(__dirname, '../../package.json'), 'utf-8')
)

const program = new Command()

program
  .name('timoro')
  .description('Autonomous local development agent for Node.js')
  .version(pkg.version, '-v, --version')

// Init command
program
  .command('init')
  .description('Initialize Timoro in current project')
  .action(async () => {
    const { initCommand } = await import('./commands/init.js')
    await initCommand()
  })

// Start command
program
  .command('start')
  .description('Start the full Timoro agent (watch + pentester)')
  .action(async () => {
    const { startCommand } = await import('./commands/start.js')
    await startCommand()
  })

// Watch command
program
  .command('watch')
  .description('Start terminal watcher')
  .option('-c, --command <cmd>', 'Command to watch', 'npm run dev')
  .action(async (options) => {
    const { watchCommand } = await import('./commands/watch.js')
    await watchCommand(options.command)
  })

// Index command
program
  .command('index')
  .description('Index all knowledge sources')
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

// Ask command
program
  .command('ask <question>')
  .description('Ask a question to the knowledge base')
  .action(async (question) => {
    const { askCommand } = await import('./commands/ask.js')
    await askCommand(question)
  })

// Askf command — ask with file creation enabled
program
  .command('askf <question>')
  .description('Ask the LLM to create files in the current directory')
  .action(async (question) => {
    const { askfCommand } = await import('./commands/askf.js')
    await askfCommand(question)
  })

// Pentest command
program
  .command('pentest')
  .description('Run security analysis')
  .option('-m, --mode <mode>', 'Mode: static or active', 'static')
  .option('-r, --report [format]', 'Generate security report (format: md, html, both)', false)
  .option('--declare-scope', 'Interactively declare authorized targets before testing')
  .action(async (options) => {
    const { pentestCommand } = await import('./commands/pentest.js')
    await pentestCommand(options.mode, { report: options.report, declareScope: options.declareScope })
  })

// Analyze command
program
  .command('analyze')
  .description('Interactive data analyst: connect to DB, generate SQL with AI, export to Excel/Dashboard')
  .option('--db <url>', 'Database URL (or set DATABASE_URL env var)')
  .option('--package-exe', 'Offer to bundle dashboards as portable Windows .exe files')
  .action(async (options) => {
    const { analyzeCommand } = await import('./commands/analyze.js')
    await analyzeCommand({ db: options.db, packageExe: options.packageExe })
  })

// Scan command
program
  .command('scan')
  .description('Scan project for malicious code patterns and compromised dependencies')
  .option('-d, --dir <path>', 'Directory to scan', './src')
  .option('-r, --report', 'Generate HTML + Markdown report in .timoro/')
  .option('--json', 'Output findings as JSON (for CI integration)')
  .action(async (options) => {
    const { scanCommand } = await import('./commands/scan.js')
    await scanCommand({
      dir: options.dir,
      report: options.report,
      json: options.json,
    })
  })

// Log command
program
  .command('log')
  .description('Display current log')
  .action(async () => {
    const { logCommand } = await import('./commands/log.js')
    await logCommand()
  })

// Reset command
program
  .command('reset')
  .description('Clear vector store and re-index')
  .action(async () => {
    const { resetCommand } = await import('./commands/reset.js')
    await resetCommand()
  })

// Test command
program
  .command('test')
  .description('Run project tests (auto-detects Jest, Vitest, Mocha, Pytest, Cargo, Go, etc.)')
  .option('-f, --file <path>', 'Run only tests related to this file')
  .action(async (options: { file?: string }) => {
    const { testCommand } = await import('./commands/test-cmd.js')
    await testCommand(options)
  })

// Undo command
program
  .command('undo')
  .description('Revert the last Timoro fix (git revert)')
  .option('-c, --commit <hash>', 'Revert a specific commit by hash')
  .option('-l, --list', 'List recent Timoro fix commits')
  .action(async (options: { commit?: string; list?: boolean }) => {
    const { undoCommand } = await import('./commands/undo.js')
    await undoCommand(options)
  })

// Restore command
program
  .command('restore')
  .description('Restore a file to its state before Timoro applied a fix')
  .option('-f, --file <path>', 'File to restore (restores latest snapshot)')
  .option('-i, --id <id>', 'Restore specific snapshot by ID')
  .option('-l, --list', 'List available snapshots')
  .action(async (options: { file?: string; id?: string; list?: boolean }) => {
    const { restoreCommand } = await import('./commands/restore.js')
    await restoreCommand(options)
  })

// CI command
program
  .command('ci')
  .description('Run headless CI pipeline: typecheck → security → tests')
  .option('-d, --dir <path>', 'Directory to scan for security findings', './src')
  .option('--skip-security', 'Skip security scan step')
  .option('--skip-tests', 'Skip test suite step')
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

// License command
const licenseCmd = program
  .command('license')
  .description('Manage your Timoro license')

licenseCmd
  .command('activate <key>')
  .description('Activate a Timoro Pro license key')
  .action(async (key: string) => {
    const { licenseActivateCommand } = await import('./commands/license.js')
    await licenseActivateCommand(key)
  })

licenseCmd
  .command('status')
  .description('Show current license status')
  .action(async () => {
    const { licenseStatusCommand } = await import('./commands/license.js')
    await licenseStatusCommand()
  })

licenseCmd
  .command('deactivate')
  .description('Deactivate license on this machine')
  .action(async () => {
    const { licenseDeactivateCommand } = await import('./commands/license.js')
    await licenseDeactivateCommand()
  })

program.parse(process.argv)

// Show help if no command
if (!process.argv.slice(2).length) {
  program.outputHelp()
}
