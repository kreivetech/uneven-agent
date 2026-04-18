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
  return path.join(os.homedir(), '.config', 'uneven-ai', 'license.json')
}

function isValidCache(obj: unknown): obj is LicenseCache {
  if (obj === null || typeof obj !== 'object') return false
  const c = obj as Record<string, unknown>
  return (
    typeof c.key === 'string'      && c.key.length > 0 &&
    (c.tier === 'pro' || c.tier === 'team') &&
    typeof c.seats === 'number'    && c.seats >= 1 &&
    typeof c.expiresAt  === 'number' &&
    typeof c.verifiedAt === 'number' &&
    typeof c.graceUntil === 'number' &&
    typeof c.machineId === 'string' && c.machineId.length > 0
  )
}

export function readLicense(): LicenseCache | null {
  try {
    const raw = fs.readFileSync(getLicensePath(), 'utf-8')
    const parsed: unknown = JSON.parse(raw)
    // Runtime validation guards against corrupted or manually-edited files —
    // TypeScript's `as LicenseCache` cast gives no runtime guarantees.
    if (!isValidCache(parsed)) return null
    return parsed
  } catch {
    return null
  }
}

export function writeLicense(data: LicenseCache): void {
  const licensePath = getLicensePath()
  // mkdirSync only here, not in getLicensePath(), so reads don't pay the
  // syscall overhead on every check() invocation.
  fs.mkdirSync(path.dirname(licensePath), { recursive: true })
  // Write to a temp file then rename — rename() is atomic on POSIX, so a
  // SIGKILL mid-write leaves either the old or new file intact, never a
  // partial write that would lose the user's stored license.
  const tmp = licensePath + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2))
  fs.renameSync(tmp, licensePath)
}

export function clearLicense(): void {
  try { fs.unlinkSync(getLicensePath()) } catch { /* already gone */ }
}
