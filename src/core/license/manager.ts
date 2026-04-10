/**
 * LicenseManager — used by every pro-gated command
 *
 * Flow on startup:
 *   1. Read cached license from ~/.config/uneven/license.json
 *   2. If no cache → free tier
 *   3. Check expiry from cached payload
 *   4. Return tier immediately (non-blocking)
 *   5. In background: call server to re-verify + update cache
 *      - Server revoked → clear cache, next command will be free tier
 *      - Network error  → extend grace period up to 30 days
 */

import { readLicense, writeLicense, clearLicense, type LicenseCache } from './storage.js'
import { parseKey } from './verifier.js'
import { getMachineId, getMachineLabel } from './fingerprint.js'

const API_BASE = 'https://api.uneven.dev'
const GRACE_EXTENSION_DAYS = 7
const GRACE_MAX_DAYS = 30

export interface LicenseResult {
  tier: 'free' | 'pro' | 'team'
  active: boolean
  expiresAt: number
  offlineGrace: boolean
}

export interface ActivationResult {
  success: boolean
  tier?: 'pro' | 'team'
  seats?: number
  message: string
}

// ─── Background server verification ──────────────────────────────────────────

function verifyWithServer(key: string, cached: LicenseCache): void {
  const machineId = getMachineId()

  fetch(`${API_BASE}/license/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, machineId, machineLabel: getMachineLabel() }),
    signal: AbortSignal.timeout(8000),
  })
    .then(r => r.json())
    .then((data: any) => {
      if (data.valid === false && data.reason === 'revoked') {
        clearLicense()
        return
      }
      if (data.valid) {
        const now = Math.floor(Date.now() / 1000)
        writeLicense({
          ...cached,
          verifiedAt: now,
          graceUntil: now + GRACE_EXTENSION_DAYS * 86400,
          expiresAt:  data.expiresAt ?? 0,
        })
      }
    })
    .catch(() => {
      // Network unavailable — extend grace period
      const now = Math.floor(Date.now() / 1000)
      const maxGrace = cached.verifiedAt + GRACE_MAX_DAYS * 86400
      const extended = Math.min(now + GRACE_EXTENSION_DAYS * 86400, maxGrace)
      writeLicense({ ...cached, graceUntil: extended })
    })
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function check(): Promise<LicenseResult> {
  const cached = readLicense()

  if (!cached) {
    return { tier: 'free', active: false, expiresAt: 0, offlineGrace: false }
  }

  const now = Math.floor(Date.now() / 1000)

  // Check key expiry from payload
  if (cached.expiresAt > 0 && cached.expiresAt < now) {
    clearLicense()
    return { tier: 'free', active: false, expiresAt: 0, offlineGrace: false }
  }

  // Check offline grace period
  if (cached.graceUntil < now) {
    clearLicense()
    return { tier: 'free', active: false, expiresAt: 0, offlineGrace: false }
  }

  // Fire-and-forget server check (non-blocking)
  verifyWithServer(cached.key, cached)

  const offlineGrace = (now - cached.verifiedAt) > 300 // >5 min since last server check

  return {
    tier:         cached.tier,
    active:       true,
    expiresAt:    cached.expiresAt,
    offlineGrace,
  }
}

export async function activate(key: string): Promise<ActivationResult> {
  const parsed = parseKey(key)
  if (!parsed.valid) {
    return { success: false, message: `Invalid key: ${parsed.reason}` }
  }

  const machineId = getMachineId()

  let data: any
  try {
    const res = await fetch(`${API_BASE}/license/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, machineId, machineLabel: getMachineLabel() }),
      signal: AbortSignal.timeout(10000),
    })
    data = await res.json()
  } catch {
    return { success: false, message: 'Could not reach license server. Check your connection.' }
  }

  if (!data.valid) {
    const messages: Record<string, string> = {
      not_found:  'Key not found. Check for typos or contact support.',
      revoked:    'This license has been revoked.',
      expired:    'This license has expired.',
      seat_limit: data.message ?? 'Machine limit reached. Deactivate another machine first.',
    }
    return { success: false, message: messages[data.reason] ?? `Activation failed: ${data.reason}` }
  }

  const now = Math.floor(Date.now() / 1000)
  writeLicense({
    key,
    tier:        data.tier,
    seats:       data.seats,
    expiresAt:   data.expiresAt ?? 0,
    verifiedAt:  now,
    graceUntil:  now + GRACE_EXTENSION_DAYS * 86400,
    machineId,
  })

  return {
    success: true,
    tier:    data.tier,
    seats:   data.seats,
    message: `License activated. Tier: ${data.tier} · ${data.seats} machine(s).`,
  }
}

export async function deactivate(): Promise<void> {
  const cached = readLicense()
  if (!cached) return

  try {
    await fetch(`${API_BASE}/license/deactivate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: cached.key, machineId: cached.machineId }),
      signal: AbortSignal.timeout(8000),
    })
  } catch { /* ignore network errors — clear locally anyway */ }

  clearLicense()
}

export async function status(): Promise<{
  active: boolean
  tier: string
  seats: number
  expiresAt: number
  verifiedAt: number
  machineId: string
} | null> {
  const cached = readLicense()
  if (!cached) return null
  return {
    active:     true,
    tier:       cached.tier,
    seats:      cached.seats,
    expiresAt:  cached.expiresAt,
    verifiedAt: cached.verifiedAt,
    machineId:  cached.machineId,
  }
}
