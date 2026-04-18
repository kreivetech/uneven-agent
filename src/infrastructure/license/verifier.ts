/**
 * Offline license key parser
 *
 * The CLI does NOT verify the HMAC (that secret lives only on the server).
 * It decodes the payload and checks structural validity + expiry.
 * Full cryptographic verification happens server-side on every /license/verify call.
 */

export type Tier = 'pro' | 'team'

export interface KeyPayload {
  id: string
  tier: Tier
  seats: number
  issued: number
  expires: number   // 0 = no expiry
  eh: string
}

export type ParseResult =
  | { valid: true;  payload: KeyPayload }
  | { valid: false; reason: 'malformed' | 'expired' | 'unknown_tier' }

export function parseKey(key: string): ParseResult {
  // Format: UNVN-{TIER}-{payload_b64url}-{hmac}
  const parts = key.split('-')
  if (parts.length < 4 || parts[0] !== 'UNVN') {
    return { valid: false, reason: 'malformed' }
  }

  // payload is everything between TIER and the last segment (hmac)
  const payloadB64 = parts.slice(2, parts.length - 1).join('-')

  let payload: KeyPayload
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
  } catch {
    return { valid: false, reason: 'malformed' }
  }

  // Validate types explicitly — truthy checks alone miss negative seats,
  // non-number expires (undefined skips the expiry check below), etc.
  if (
    typeof payload.id !== 'string'      || payload.id.length === 0 ||
    typeof payload.tier !== 'string'    ||
    typeof payload.seats !== 'number'   || payload.seats < 1 ||
    typeof payload.expires !== 'number' ||
    typeof payload.issued !== 'number'
  ) {
    return { valid: false, reason: 'malformed' }
  }

  if (!['pro', 'team'].includes(payload.tier)) {
    return { valid: false, reason: 'unknown_tier' }
  }

  if (payload.expires > 0 && payload.expires < Math.floor(Date.now() / 1000)) {
    return { valid: false, reason: 'expired' }
  }

  return { valid: true, payload }
}
