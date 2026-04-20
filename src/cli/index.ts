#!/usr/bin/env node
import 'dotenv/config'
import { Command } from 'commander'
import chalk from 'chalk'
import { readFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

import { registerErrorHandlers } from './errors.js'
import { printHelp } from './help.js'
import { registerCommands } from './registry/index.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf-8'))

// ─── Setup ───────────────────────────────────────────────────────────────────

registerErrorHandlers()

const program = new Command()

program
  .name('uneven-ai')
  .description('Autonomous local development agent')
  .version(pkg.version, '-v, --version', 'Show version')
  .helpOption(false)
  .addHelpCommand(false)
  .option('--autofix <boolean>', 'Enable or disable auto-fix for the current session')
  .option('-h, --help', 'Show this help')

registerCommands(program)

// ─── Main Logic ───────────────────────────────────────────────────────────────

async function main() {
  program.parse(process.argv)
  const opts = program.opts()

  // Handle global --autofix flag
  if (opts.autofix !== undefined) {
    const { SessionManager } = await import('../domain/entities/session/index.js')
    const session = new SessionManager()
    const val = opts.autofix === 'true' || opts.autofix === '1' || opts.autofix === 'yes'
    session.updateAutoFix(val)
    console.log(chalk.green(`✓ Auto-fix ${val ? 'enabled' : 'disabled'} for current session`))
    
    if (process.argv.slice(2).filter(a => !a.startsWith('--autofix')).length === 0) {
      process.exit(0)
    }
  }

  const hasCommand = process.argv.slice(2).some(a => !a.startsWith('-'))

  if (opts.help) {
    printHelp(pkg.version)
  } else if (!hasCommand) {
    const { shellCommand } = await import('./commands/shell.js')
    await shellCommand()
  }
}

main().catch((err) => {
  console.error(chalk.red(`\n  ✗ Critical error: ${err.message}`))
  process.exit(1)
})
