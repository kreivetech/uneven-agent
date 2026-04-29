import type { WebhookFormatter, NotificationPayload, WebhookProvider } from '../../../interfaces/index.js'

export const SlackFormatter: WebhookFormatter = {
  provider: 'slack',

  format(payload: NotificationPayload): object {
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
}
