import { describe, it, expect } from '@jest/globals'
import {
  detectProvider,
  buildSlackPayload,
  buildDiscordPayload,
  buildGenericPayload,
  buildWebhookPayload,
  type NotificationPayload,
} from '../src/application/notifications/webhook-notifier.js'

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const ERROR_PAYLOAD: NotificationPayload = {
  type: 'error',
  errorMessage: 'TypeError: Cannot read properties of undefined',
  file: 'src/app.ts',
  line: 42,
  processLabel: 'dev',
}

const FIX_PAYLOAD: NotificationPayload = {
  type: 'fix',
  errorMessage: 'TypeError: Cannot read properties of undefined',
  file: 'src/app.ts',
  line: 42,
  processLabel: 'dev',
  fixApplied: 'Added null check before property access',
}

const MINIMAL_PAYLOAD: NotificationPayload = {
  type: 'error',
  errorMessage: 'SyntaxError: Unexpected end of input',
}

// ─── detectProvider ───────────────────────────────────────────────────────────

describe('detectProvider', () => {
  it('detects discord.com webhook URLs', () => {
    expect(detectProvider('https://discord.com/api/webhooks/123/abc')).toBe('discord')
  })

  it('detects discordapp.com webhook URLs', () => {
    expect(detectProvider('https://discordapp.com/api/webhooks/123/abc')).toBe('discord')
  })

  it('detects Slack incoming webhook URLs', () => {
    expect(detectProvider('https://hooks.slack.com/services/T00/B00/xyz')).toBe('slack')
  })

  it('returns generic for unrecognised URLs', () => {
    expect(detectProvider('https://example.com/hooks/mywebhook')).toBe('generic')
  })

  it('returns generic for empty string', () => {
    expect(detectProvider('')).toBe('generic')
  })

  it('returns generic for a plain HTTPS URL with no known domain', () => {
    expect(detectProvider('https://mattermost.company.com/hooks/xyz')).toBe('generic')
  })
})

// ─── buildSlackPayload ────────────────────────────────────────────────────────

describe('buildSlackPayload', () => {
  it('returns an object with a blocks array', () => {
    const result = buildSlackPayload(ERROR_PAYLOAD) as any
    expect(Array.isArray(result.blocks)).toBe(true)
  })

  it('includes the error message in the blocks', () => {
    const raw = JSON.stringify(buildSlackPayload(ERROR_PAYLOAD))
    expect(raw).toContain(ERROR_PAYLOAD.errorMessage)
  })

  it('includes file and line as location', () => {
    const raw = JSON.stringify(buildSlackPayload(ERROR_PAYLOAD))
    expect(raw).toContain('src/app.ts:42')
  })

  it('includes process label', () => {
    const raw = JSON.stringify(buildSlackPayload(ERROR_PAYLOAD))
    expect(raw).toContain('dev')
  })

  it('uses error header for type=error', () => {
    const raw = JSON.stringify(buildSlackPayload(ERROR_PAYLOAD))
    expect(raw).toContain('Error detected')
  })

  it('uses fix header for type=fix', () => {
    const raw = JSON.stringify(buildSlackPayload(FIX_PAYLOAD))
    expect(raw).toContain('Fix applied')
  })

  it('includes fix explanation when fixApplied is set', () => {
    const raw = JSON.stringify(buildSlackPayload(FIX_PAYLOAD))
    expect(raw).toContain('Added null check before property access')
  })

  it('omits fix block when fixApplied is absent', () => {
    const raw = JSON.stringify(buildSlackPayload(ERROR_PAYLOAD))
    expect(raw).not.toContain('Fix applied')
  })

  it('works with minimal payload (no file, line or process)', () => {
    const result = buildSlackPayload(MINIMAL_PAYLOAD) as any
    expect(Array.isArray(result.blocks)).toBe(true)
  })
})

// ─── buildDiscordPayload ──────────────────────────────────────────────────────

describe('buildDiscordPayload', () => {
  it('returns an object with an embeds array', () => {
    const result = buildDiscordPayload(ERROR_PAYLOAD) as any
    expect(Array.isArray(result.embeds)).toBe(true)
    expect(result.embeds.length).toBeGreaterThan(0)
  })

  it('includes the error message', () => {
    const raw = JSON.stringify(buildDiscordPayload(ERROR_PAYLOAD))
    expect(raw).toContain(ERROR_PAYLOAD.errorMessage)
  })

  it('includes the file path', () => {
    const raw = JSON.stringify(buildDiscordPayload(ERROR_PAYLOAD))
    expect(raw).toContain('src/app.ts')
  })

  it('uses red colour for type=error', () => {
    const embed = (buildDiscordPayload(ERROR_PAYLOAD) as any).embeds[0]
    expect(embed.color).toBe(0xff4444)
  })

  it('uses green colour for type=fix', () => {
    const embed = (buildDiscordPayload(FIX_PAYLOAD) as any).embeds[0]
    expect(embed.color).toBe(0x00ff8c)
  })

  it('includes fix field when fixApplied is provided', () => {
    const raw = JSON.stringify(buildDiscordPayload(FIX_PAYLOAD))
    expect(raw).toContain('Added null check before property access')
  })

  it('includes a timestamp in ISO format', () => {
    const embed = (buildDiscordPayload(ERROR_PAYLOAD) as any).embeds[0]
    expect(typeof embed.timestamp).toBe('string')
    expect(() => new Date(embed.timestamp)).not.toThrow()
  })
})

// ─── buildGenericPayload ──────────────────────────────────────────────────────

describe('buildGenericPayload', () => {
  it('includes source as uneven-ai', () => {
    const result = buildGenericPayload(ERROR_PAYLOAD) as any
    expect(result.source).toBe('uneven-ai')
  })

  it('sets event to error-detected for type=error', () => {
    const result = buildGenericPayload(ERROR_PAYLOAD) as any
    expect(result.event).toBe('error-detected')
  })

  it('sets event to fix-applied for type=fix', () => {
    const result = buildGenericPayload(FIX_PAYLOAD) as any
    expect(result.event).toBe('fix-applied')
  })

  it('includes error message under error.message', () => {
    const result = buildGenericPayload(ERROR_PAYLOAD) as any
    expect(result.error.message).toBe(ERROR_PAYLOAD.errorMessage)
  })

  it('includes file and line under error', () => {
    const result = buildGenericPayload(ERROR_PAYLOAD) as any
    expect(result.error.file).toBe('src/app.ts')
    expect(result.error.line).toBe(42)
  })

  it('includes fix under top-level fix key when present', () => {
    const result = buildGenericPayload(FIX_PAYLOAD) as any
    expect(result.fix).toContain('null check')
  })

  it('omits fix key when fixApplied is absent', () => {
    const result = buildGenericPayload(ERROR_PAYLOAD) as any
    expect(result.fix).toBeUndefined()
  })

  it('includes a timestamp', () => {
    const result = buildGenericPayload(ERROR_PAYLOAD) as any
    expect(typeof result.timestamp).toBe('string')
  })
})

// ─── buildWebhookPayload ──────────────────────────────────────────────────────

describe('buildWebhookPayload', () => {
  it('routes discord.com URLs to Discord format', () => {
    const result = buildWebhookPayload('https://discord.com/api/webhooks/1/x', ERROR_PAYLOAD) as any
    expect(Array.isArray(result.embeds)).toBe(true)
  })

  it('routes hooks.slack.com URLs to Slack format', () => {
    const result = buildWebhookPayload('https://hooks.slack.com/services/T/B/x', ERROR_PAYLOAD) as any
    expect(Array.isArray(result.blocks)).toBe(true)
  })

  it('routes unknown URLs to generic format', () => {
    const result = buildWebhookPayload('https://my-internal-hook.example.com', ERROR_PAYLOAD) as any
    expect(result.source).toBe('uneven-ai')
  })
})
