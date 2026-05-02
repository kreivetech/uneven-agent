import type { WebhookFormatter, NotificationPayload } from '../../../interfaces/index.js'

export const GenericFormatter: WebhookFormatter = {
  provider: 'generic',

  format(payload: NotificationPayload): object {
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
}
