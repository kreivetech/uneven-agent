/**
 * License cache storage — ~/.config/uneven/license.json
 * Global to the user, not per-project.
 */

import * as fs from 'fs'
import * as path from 'path'
import os from 'os'

export interface LicenseCache {
  key: string
  tier: 'pro' | 'team'
  seats: number
  expiresAt: number       // Unix seconds — 0 = no expiry
  verifiedAt: number      // Unix seconds of last successful server check
  graceUntil: number      // Unix seconds — offline grace period deadline
  machineId: string
}

function getLicensePath(): string {
  const configDir = path.join(os.homedir(), '.config', 'uneven-ai')
  fs.mkdirSync(configDir, { recursive: true })
  return path.join(configDir, 'license.json')
}

export function readLicense(): LicenseCache | null {
  try {
    const raw = fs.readFileSync(getLicensePath(), 'utf-8')
    return JSON.parse(raw) as LicenseCache
  } catch {
    return null
  }
}

export function writeLicense(data: LicenseCache): void {
  fs.writeFileSync(getLicensePath(), JSON.stringify(data, null, 2))
}

export function clearLicense(): void {
  try { fs.unlinkSync(getLicensePath()) } catch { /* already gone */ }
}
