import { Command } from 'commander'
import { registerSetupCommands } from './setup.js'
import { registerToolCommands } from './tools.js'

/**
 * Register all CLI commands to the program instance.
 */
export function registerCommands(program: Command): void {
  registerSetupCommands(program)
  registerToolCommands(program)
}
