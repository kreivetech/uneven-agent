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
    .then(r => {
      // Treat server errors (5xx, 4xx) as network unavailability — they
      // should extend grace rather than silently parsing an HTML error body.
      if (!r.ok) throw new Error(`server ${r.status}`)
      return r.json()
    })
    .then((data: any) => {
      if (data.valid === false && data.reason === 'revoked') {
        clearLicense()
        return
      }
      if (data.valid) {
        const now = Math.floor(Date.now() / 1000)
        try {
          writeLicense({
            ...cached,
            verifiedAt: now,
            graceUntil: now + GRACE_EXTENSION_DAYS * 86400,
            expiresAt:  data.expiresAt ?? 0,
          })
        } catch { /* disk write failure — non-fatal, will retry on next check */ }
      }
    })
    .catch(() => {
      // Network unavailable or server error — extend grace period.
      // writeLicense() is wrapped in try-catch so a disk failure here does
      // not produce an UnhandledPromiseRejection that would crash the process.
      const now = Math.floor(Date.now() / 1000)
      const maxGrace = cached.verifiedAt + GRACE_MAX_DAYS * 86400
      const extended = Math.min(now + GRACE_EXTENSION_DAYS * 86400, maxGrace)
      try { writeLicense({ ...cached, graceUntil: extended }) } catch { /* non-fatal */ }
    })
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function check(): Promise<LicenseResult> {
  const cached = readLicense()
  const now = Math.floor(Date.now() / 1000)

  if (!cached) {
    return { tier: 'free', active: false, expiresAt: 0, offlineGrace: false }
  }

  const result: LicenseResult = {
    tier: cached.tier,
    active: cached.expiresAt === 0 || now < cached.expiresAt || now < cached.graceUntil,
    expiresAt: cached.expiresAt,
    offlineGrace: (cached.expiresAt !== 0 && now > cached.expiresAt) && now < cached.graceUntil,
  }

  // Background check
  verifyWithServer(cached.key, cached)

  return result
}

export async function activate(key: string): Promise<ActivationResult> {
  const parsed = parseKey(key)
  if (!parsed.valid) {
    return { success: false, message: `[UE-02000004] Invalid key: ${parsed.reason}` }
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
    return { success: false, message: '[UE-02000003] Could not reach license server. Check your connection.' }
  }

  if (!data.valid) {
    const messages: Record<string, string> = {
      not_found:  'Key not found. Check for typos or contact support.',
      revoked:    'This license has been revoked.',
      expired:    'This license has expired.',
      seat_limit: data.message ?? 'Machine limit reached. Deactivate another machine first.',
    }
    return { success: false, message: `[UE-02000005] ${messages[data.reason] ?? `Activation failed: ${data.reason}`}` }
  }

  // Validate server-supplied fields before persisting — a schema change or
  // unexpected response must not store invalid data that breaks future reads.
  if (data.tier !== 'pro' && data.tier !== 'team') {
    return { success: false, message: `Activation failed: unexpected tier '${data.tier}' from server.` }
  }
  if (typeof data.seats !== 'number' || data.seats < 1) {
    return { success: false, message: 'Activation failed: invalid seat count from server.' }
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
  const now = Math.floor(Date.now() / 1000)
  return {
    // Mirror the same logic as check() — hardcoding true here caused status
    // to report active even for expired licenses past their grace period.
    active:     cached.expiresAt === 0 || now < cached.expiresAt || now < cached.graceUntil,
    tier:       cached.tier,
    seats:      cached.seats,
    expiresAt:  cached.expiresAt,
    verifiedAt: cached.verifiedAt,
    machineId:  cached.machineId,
  }
}
