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
  if (process.env.UNEVEN_INTERNAL_DEV === 'true') return
  const license = await check()

  if (license.tier === 'free' || !license.active) {
    const msg = `
  [UE-02000001] This feature requires Uneven Pro.

  Upgrade at:  https://uneven.dev/pricing
  Activate:    uneven-ai license activate <your-key>
    `
    throw new Error(msg)
  }
}

/** Returns true if the current machine has an active Team license. Never throws. */
export async function checkTeam(): Promise<boolean> {
  const license = await check()
  return license.active && license.tier === 'team'
}

export async function requireTeam(): Promise<void> {
  if (process.env.UNEVEN_INTERNAL_DEV === 'true') return
  const license = await check()

  if (license.tier !== 'team' || !license.active) {
    const msg = `
  [UE-02000002] This feature requires Uneven Team.

  Upgrade at:  https://uneven.dev/pricing
  Activate:    uneven-ai license activate <your-key>
    `
    throw new Error(msg)
  }
}
