import { describe, it, expect } from '@jest/globals'
import type { NotificationPayload } from '../src/interfaces/index.js'
import { FormatterRegistry } from '../src/application/notifications/formatter-registry.js'
import { SlackFormatter } from '../src/application/notifications/formatters/slack.js'
import { DiscordFormatter } from '../src/application/notifications/formatters/discord.js'
import { GenericFormatter } from '../src/application/notifications/formatters/generic.js'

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

// ─── detectProvider (via Registry private access test or indirect) ───────────

describe('FormatterRegistry.detectProvider (indirectly via format)', () => {
  it('detects discord.com webhook URLs', () => {
    const result = FormatterRegistry.format('https://discord.com/api/webhooks/123/abc', ERROR_PAYLOAD) as any
    expect(Array.isArray(result.embeds)).toBe(true)
  })

  it('detects Slack incoming webhook URLs', () => {
    const result = FormatterRegistry.format('https://hooks.slack.com/services/T00/B00/xyz', ERROR_PAYLOAD) as any
    expect(Array.isArray(result.blocks)).toBe(true)
  })
})

// ─── SlackFormatter ───────────────────────────────────────────────────────────

describe('SlackFormatter', () => {
  it('returns an object with a blocks array', () => {
    const result = SlackFormatter.format(ERROR_PAYLOAD) as any
    expect(Array.isArray(result.blocks)).toBe(true)
  })

  it('includes the error message in the blocks', () => {
    const raw = JSON.stringify(SlackFormatter.format(ERROR_PAYLOAD))
    expect(raw).toContain(ERROR_PAYLOAD.errorMessage)
  })

  it('includes file and line as location', () => {
    const raw = JSON.stringify(SlackFormatter.format(ERROR_PAYLOAD))
    expect(raw).toContain('src/app.ts:42')
  })

  it('uses error header for type=error', () => {
    const raw = JSON.stringify(SlackFormatter.format(ERROR_PAYLOAD))
    expect(raw).toContain('Error detected')
  })

  it('uses fix header for type=fix', () => {
    const raw = JSON.stringify(SlackFormatter.format(FIX_PAYLOAD))
    expect(raw).toContain('Fix applied')
  })

  it('includes fix explanation when fixApplied is set', () => {
    const raw = JSON.stringify(SlackFormatter.format(FIX_PAYLOAD))
    expect(raw).toContain('Added null check before property access')
  })
})

// ─── DiscordFormatter ─────────────────────────────────────────────────────────

describe('DiscordFormatter', () => {
  it('returns an object with an embeds array', () => {
    const result = DiscordFormatter.format(ERROR_PAYLOAD) as any
    expect(Array.isArray(result.embeds)).toBe(true)
    expect(result.embeds.length).toBeGreaterThan(0)
  })

  it('includes the error message', () => {
    const raw = JSON.stringify(DiscordFormatter.format(ERROR_PAYLOAD))
    expect(raw).toContain(ERROR_PAYLOAD.errorMessage)
  })

  it('uses red colour for type=error', () => {
    const embed = (DiscordFormatter.format(ERROR_PAYLOAD) as any).embeds[0]
    expect(embed.color).toBe(0xff4444)
  })

  it('uses green colour for type=fix', () => {
    const embed = (DiscordFormatter.format(FIX_PAYLOAD) as any).embeds[0]
    expect(embed.color).toBe(0x00ff8c)
  })

  it('includes a timestamp in ISO format', () => {
    const embed = (DiscordFormatter.format(ERROR_PAYLOAD) as any).embeds[0]
    expect(typeof embed.timestamp).toBe('string')
    expect(() => new Date(embed.timestamp)).not.toThrow()
  })
})

// ─── GenericFormatter ─────────────────────────────────────────────────────────

describe('GenericFormatter', () => {
  it('includes source as uneven-ai', () => {
    const result = GenericFormatter.format(ERROR_PAYLOAD) as any
    expect(result.source).toBe('uneven-ai')
  })

  it('sets event to error-detected for type=error', () => {
    const result = GenericFormatter.format(ERROR_PAYLOAD) as any
    expect(result.event).toBe('error-detected')
  })

  it('sets event to fix-applied for type=fix', () => {
    const result = GenericFormatter.format(FIX_PAYLOAD) as any
    expect(result.event).toBe('fix-applied')
  })

  it('includes error message under error.message', () => {
    const result = GenericFormatter.format(ERROR_PAYLOAD) as any
    expect(result.error.message).toBe(ERROR_PAYLOAD.errorMessage)
  })

  it('includes file and line under error', () => {
    const result = GenericFormatter.format(ERROR_PAYLOAD) as any
    expect(result.error.file).toBe('src/app.ts')
    expect(result.error.line).toBe(42)
  })
})

// ─── FormatterRegistry ────────────────────────────────────────────────────────

describe('FormatterRegistry', () => {
  it('routes discord.com URLs to Discord format', () => {
    const result = FormatterRegistry.format('https://discord.com/api/webhooks/1/x', ERROR_PAYLOAD) as any
    expect(Array.isArray(result.embeds)).toBe(true)
  })

  it('routes hooks.slack.com URLs to Slack format', () => {
    const result = FormatterRegistry.format('https://hooks.slack.com/services/T/B/x', ERROR_PAYLOAD) as any
    expect(Array.isArray(result.blocks)).toBe(true)
  })

  it('routes unknown URLs to generic format', () => {
    const result = FormatterRegistry.format('https://my-internal-hook.example.com', ERROR_PAYLOAD) as any
    expect(result.source).toBe('uneven-ai')
  })
})
