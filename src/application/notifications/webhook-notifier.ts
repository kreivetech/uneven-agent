/**
 * Webhook Notifier — Pro
 *
 * Sends structured error/fix notifications to Slack, Discord, or any
 * generic JSON webhook. Auto-detects the provider from the URL.
 * Refactored to use modular formatters and a central registry.
 */

import type { NotificationPayload } from '../../interfaces/index.js'
import { FormatterRegistry } from './formatter-registry.js'
import { sanitizeEngineError } from '../../infrastructure/utils/llm-error.js'

export class WebhookNotifier {
  constructor(private readonly webhookUrl: string) {}

  /**
   * Send a notification to the configured webhook.
   * Handles formatting based on the destination provider (Slack, Discord, etc.).
   */
  async notify(payload: NotificationPayload): Promise<void> {
    if (!this.webhookUrl) return

    try {
      const body = FormatterRegistry.format(this.webhookUrl, payload)
      
      const response = await fetch(this.webhookUrl, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
        signal:  AbortSignal.timeout(8_000), // Resilient 8s timeout
      })

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'No error body')
        throw new Error(`Webhook HTTP ${response.status}: ${errorText.slice(0, 100)}`)
      }
    } catch (err) {
      // We rethrow but with more context; the caller (orchestrator) decides if it's fatal
      throw new Error(`WebhookNotifier: Failed to send notification: ${sanitizeEngineError(err)}`)
    }
  }
}
