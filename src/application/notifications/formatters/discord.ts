import type { WebhookFormatter, NotificationPayload } from '../../../interfaces/index.js'

export const DiscordFormatter: WebhookFormatter = {
  provider: 'discord',

  format(payload: NotificationPayload): object {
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
}
