#!/usr/bin/env node

/**
 * Timoro CLI
 *
 * Command-line interface for Timoro
 */

import { Command } from 'commander'
import { readFileSync } from 'fs'
import { join } from 'path'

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
    const { initCommand } = await import('./commands/init')
    await initCommand()
  })

// Start command
program
  .command('start')
  .description('Start the full Timoro agent (watch + pentester)')
  .action(async () => {
    const { startCommand } = await import('./commands/start')
    await startCommand()
  })

// Watch command
program
  .command('watch')
  .description('Start terminal watcher')
  .option('-c, --command <cmd>', 'Command to watch', 'npm run dev')
  .action(async (options) => {
    const { watchCommand } = await import('./commands/watch')
    await watchCommand(options.command)
  })

// Index command
program
  .command('index')
  .description('Index all knowledge sources')
  .option('-d, --dir <path>', 'Directory to index (overrides config)')
  .action(async (options: { dir?: string }) => {
    const { indexCommand } = await import('./commands/index')
    await indexCommand(options)
  })

// Ask command
program
  .command('ask <question>')
  .description('Ask a question to the knowledge base')
  .action(async (question) => {
    const { askCommand } = await import('./commands/ask')
    await askCommand(question)
  })

// Pentest command
program
  .command('pentest')
  .description('Run security analysis')
  .option('-m, --mode <mode>', 'Mode: static or active', 'static')
  .action(async (options) => {
    const { pentestCommand } = await import('./commands/pentest')
    await pentestCommand(options.mode)
  })

// Log command
program
  .command('log')
  .description('Display current log')
  .action(async () => {
    const { logCommand } = await import('./commands/log')
    await logCommand()
  })

// Reset command
program
  .command('reset')
  .description('Clear vector store and re-index')
  .action(async () => {
    const { resetCommand } = await import('./commands/reset')
    await resetCommand()
  })

program.parse(process.argv)

// Show help if no command
if (!process.argv.slice(2).length) {
  program.outputHelp()
}
