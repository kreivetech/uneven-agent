/**
 * Pro feature gate — call at the top of every pro-gated command.
 * Exits the process with a friendly message if the user is on free tier.
 */

import chalk from 'chalk'
import { check } from './manager.js'

/** Returns true if the current machine has an active Pro (or Team) license. Never throws. */
export async function checkPro(): Promise<boolean> {
  const license = await check()
  return license.active && license.tier !== 'free'
}

export async function requirePro(): Promise<void> {
  const license = await check()

  if (license.tier === 'free' || !license.active) {
    console.log()
    console.log(chalk.yellow('  This feature requires Uneven Pro.'))
    console.log()
    console.log(chalk.dim('  Upgrade at:  ') + chalk.cyan('https://uneven.dev/pricing'))
    console.log(chalk.dim('  Activate:    ') + chalk.cyan('uneven-ai license activate <your-key>'))
    console.log()
    process.exit(1)
  }
}
