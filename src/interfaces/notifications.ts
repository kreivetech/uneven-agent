/**
 * Webhook Provider Types supported by the engine.
 */
export type WebhookProvider = 'slack' | 'discord' | 'generic'

/**
 * Payload structure for notifications sent via webhooks.
 */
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

/**
 * Contract for webhook payload formatters.
 */
export interface WebhookFormatter {
  provider: WebhookProvider
  format(payload: NotificationPayload): object
}
