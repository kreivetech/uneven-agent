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
  const opts = program.opts()

  // Handle global --autofix flag before parsing commands
  if (process.argv.includes('--autofix')) {
    const idx = process.argv.indexOf('--autofix')
    const valStr = process.argv[idx + 1]
    const { SessionManager } = await import('../domain/entities/session/index.js')
    const session = new SessionManager()
    const val = valStr === 'true' || valStr === '1' || valStr === 'yes'
    session.updateAutoFix(val)
    console.log(chalk.green(`✓ Auto-fix ${val ? 'enabled' : 'disabled'} for current session`))
  }

  const hasCommand = process.argv.slice(2).some(a => !a.startsWith('-'))

  if (!hasCommand && !process.argv.includes('-h') && !process.argv.includes('--help')) {
    const { shellCommand } = await import('./commands/shell.js')
    await shellCommand()
    return
  }

  program.parse(process.argv)

  if (opts.help) {
    printHelp(pkg.version)
  }
}

main().catch((err) => {
  console.error(chalk.red(`\n  ✗ Critical error: ${err.message}`))
  process.exit(1)
})
