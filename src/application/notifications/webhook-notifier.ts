/**
 * Webhook Notifier — Pro
 *
 * Sends structured error/fix notifications to Slack, Discord, or any
 * generic JSON webhook. Auto-detects the provider from the URL so the
 * user only has to supply a single webhookUrl in uneven.config.ts.
 */

export type WebhookProvider = 'slack' | 'discord' | 'generic'

export interface NotificationPayload {
  /** 'error' = new error detected; 'fix' = fix was applied */
  type: 'error' | 'fix'
  errorMessage: string
  file?: string
  line?: number
  processLabel?: string
  /** Human-readable explanation of the fix (only present when type='fix') */
  fixApplied?: string
}

// ─── Pure helpers (testable without I/O) ─────────────────────────────────────

/**
 * Detects the webhook provider from the URL.
 * Returns 'slack', 'discord', or 'generic'.
 */
export function detectProvider(url: string): WebhookProvider {
  if (url.includes('discord.com/api/webhooks') || url.includes('discordapp.com')) return 'discord'
  if (url.includes('hooks.slack.com')) return 'slack'
  return 'generic'
}

/**
 * Builds a Slack Block Kit payload for the given notification.
 */
export function buildSlackPayload(payload: NotificationPayload): object {
  const isfix  = payload.type === 'fix'
  const header = isfix ? '✓ Fix applied' : '⚠ Error detected'
  const blocks: object[] = [
    {
      type: 'header',
      text: { type: 'plain_text', text: header, emoji: true },
    },
  ]

  const fields: object[] = []
  if (payload.processLabel) {
    fields.push({ type: 'mrkdwn', text: `*Process:* ${payload.processLabel}` })
  }
  if (payload.file) {
    const loc = payload.line ? `${payload.file}:${payload.line}` : payload.file
    fields.push({ type: 'mrkdwn', text: `*Location:* ${loc}` })
  }
  if (fields.length > 0) {
    blocks.push({ type: 'section', fields })
  }

  blocks.push({
    type: 'section',
    text: { type: 'mrkdwn', text: payload.errorMessage },
  })

  if (payload.fixApplied) {
    blocks.push({
      type: 'section',
      text: { type: 'mrkdwn', text: `*Fix applied:* ${payload.fixApplied}` },
    })
  }

  blocks.push({ type: 'divider' })
  blocks.push({
    type: 'context',
    elements: [{ type: 'mrkdwn', text: '_Sent by Uneven AI_' }],
  })

  return { blocks }
}

/**
 * Builds a Discord Embed payload for the given notification.
 */
export function buildDiscordPayload(payload: NotificationPayload): object {
  const isfix = payload.type === 'fix'
  const title = isfix ? '✓ Fix applied' : '⚠ Error detected'
  const color = isfix ? 0x00ff8c : 0xff4444  // green for fix, red for error

  const fields: object[] = []
  if (payload.processLabel) {
    fields.push({ name: 'Process', value: payload.processLabel, inline: true })
  }
  if (payload.file) {
    const loc = payload.line ? `${payload.file}:${payload.line}` : payload.file
    fields.push({ name: 'Location', value: loc, inline: true })
  }
  fields.push({ name: 'Error', value: payload.errorMessage.slice(0, 1024), inline: false })
  if (payload.fixApplied) {
    fields.push({ name: 'Fix', value: payload.fixApplied, inline: false })
  }

  return {
    embeds: [
      {
        title,
        color,
        fields,
        footer: { text: 'Uneven AI' },
        timestamp: new Date().toISOString(),
      },
    ],
  }
}

/**
 * Builds a generic JSON payload, suitable for custom webhook receivers.
 */
export function buildGenericPayload(payload: NotificationPayload): object {
  return {
    source: 'uneven-ai',
    event: payload.type === 'fix' ? 'fix-applied' : 'error-detected',
    timestamp: new Date().toISOString(),
    error: {
      message: payload.errorMessage,
      file:    payload.file ?? null,
      line:    payload.line ?? null,
      process: payload.processLabel ?? null,
    },
    ...(payload.fixApplied ? { fix: payload.fixApplied } : {}),
  }
}

/**
 * Routes to the correct payload builder based on the URL.
 * Pure — suitable for unit testing without network I/O.
 */
export function buildWebhookPayload(url: string, payload: NotificationPayload): object {
  const provider = detectProvider(url)
  if (provider === 'slack')   return buildSlackPayload(payload)
  if (provider === 'discord') return buildDiscordPayload(payload)
  return buildGenericPayload(payload)
}

// ─── Notifier class ───────────────────────────────────────────────────────────

export class WebhookNotifier {
  constructor(private readonly webhookUrl: string) {}

  async notify(payload: NotificationPayload): Promise<void> {
    const body = buildWebhookPayload(this.webhookUrl, payload)
    const response = await fetch(this.webhookUrl, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
      signal:  AbortSignal.timeout(8_000),
    })
    if (!response.ok) {
      throw new Error(`Webhook HTTP ${response.status}: ${response.statusText}`)
    }
  }
}
