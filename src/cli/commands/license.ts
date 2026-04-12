/**
 * License command
 *
 * uneven-ai license activate <key>  — activate a Pro/Team license on this machine
 * uneven-ai license status           — show current license status
 * uneven-ai license deactivate       — remove this machine from the license
 */

import ora from 'ora'
import { license } from '../../infrastructure/index.js'
const { LicenseManager } = license
import { t, box, section, ok, fail, info, hint, blank } from '../theme.js'

export async function licenseActivateCommand(key: string): Promise<void> {
  const spinner = ora({ text: t.dim('Activating license...'), color: 'blue' }).start()

  const result = await LicenseManager.activate(key.trim())

  if (result.success) {
    spinner.succeed(t.green('✓ ') + t.crystal(result.message))
    blank()
    info('Run any Uneven command to start using Pro features.')
    blank()
  } else {
    spinner.fail(t.rust('Activation failed'))
    console.error(t.rust(`  ${result.message}`))
    blank()
    hint(`Upgrade at  uneven.dev/pricing`)
    blank()
    process.exit(1)
  }
}

export async function licenseStatusCommand(): Promise<void> {
  const licenseInfo = await LicenseManager.status()

  blank()

  if (!licenseInfo) {
    console.log(t.dim('  ◈  No active license on this machine.'))
    blank()
    hint(`Upgrade at       uneven.dev/pricing`)
    hint(`Activate with    uneven-ai license activate <key>`)
    blank()
    return
  }

  const expires = licenseInfo.expiresAt > 0
    ? new Date(licenseInfo.expiresAt * 1000).toLocaleDateString()
    : 'No expiry'

  const verified = new Date(licenseInfo.verifiedAt * 1000).toLocaleString()
  const tier = licenseInfo.tier.toUpperCase()

  box.status([
    { icon: t.green('◈'), label: t.crystal('License'), value: t.green('ACTIVE') },
    { icon: t.dim('·'), label: t.dim('Tier'),       value: t.bright(tier) },
    { icon: t.dim('·'), label: t.dim('Seats'),      value: t.crystal(String(licenseInfo.seats)) },
    { icon: t.dim('·'), label: t.dim('Expires'),    value: t.crystal(expires) },
    { icon: t.dim('·'), label: t.dim('Verified'),   value: t.dim(verified) },
    { icon: t.dim('·'), label: t.dim('Machine'),    value: t.dim(licenseInfo.machineId.slice(0, 16) + '…') },
  ])

  blank()
}

export async function licenseDeactivateCommand(): Promise<void> {
  const spinner = ora({ text: t.dim('Removing license from this machine...'), color: 'blue' }).start()
  await LicenseManager.deactivate()
  spinner.succeed(t.green('✓ ') + t.crystal('License deactivated on this machine'))
  blank()
  info('The license seat is now free for another machine.')
  blank()
}
