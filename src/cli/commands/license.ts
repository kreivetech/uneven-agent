/**
 * License command
 *
 * timoro license activate <key>  — activate a Pro/Team license on this machine
 * timoro license status           — show current license status
 * timoro license deactivate       — remove this machine from the license
 */

import chalk from 'chalk'
import ora from 'ora'
import * as LicenseManager from '../../core/license/manager.js'

export async function licenseActivateCommand(key: string): Promise<void> {
  const spinner = ora('Activating license...').start()

  const result = await LicenseManager.activate(key.trim())

  if (result.success) {
    spinner.succeed(chalk.green(`✓ ${result.message}`))
    console.log(chalk.dim('\n  Run any timoro command to start using Pro features.'))
  } else {
    spinner.fail(chalk.red(`✗ ${result.message}`))
    process.exit(1)
  }
}

export async function licenseStatusCommand(): Promise<void> {
  const info = await LicenseManager.status()

  if (!info) {
    console.log(chalk.dim('\n  No active license on this machine.'))
    console.log(chalk.dim('  Upgrade at ') + chalk.cyan('https://timoro.dev/pricing'))
    console.log(chalk.dim('  Activate:  ') + chalk.cyan('timoro license activate <key>\n'))
    return
  }

  const expires = info.expiresAt > 0
    ? new Date(info.expiresAt * 1000).toLocaleDateString()
    : 'Never'

  const verified = new Date(info.verifiedAt * 1000).toLocaleString()

  console.log()
  console.log(chalk.green('  ✓ License active'))
  console.log(chalk.dim('  Tier:       ') + chalk.cyan(info.tier.toUpperCase()))
  console.log(chalk.dim('  Seats:      ') + info.seats)
  console.log(chalk.dim('  Expires:    ') + expires)
  console.log(chalk.dim('  Verified:   ') + verified)
  console.log(chalk.dim('  Machine ID: ') + info.machineId.slice(0, 16) + '...')
  console.log()
}

export async function licenseDeactivateCommand(): Promise<void> {
  const spinner = ora('Deactivating license on this machine...').start()
  await LicenseManager.deactivate()
  spinner.succeed(chalk.green('✓ License removed from this machine.'))
  console.log(chalk.dim('  The license seat is now free for another machine.'))
}
