import type { NotificationPayload } from '../../interfaces/index.js'
import { FormatterRegistry } from './formatter-registry.js'
import { sanitizeEngineError } from '../../infrastructure/utils/llm-error.js'
import { SecurityGuard } from '../../infrastructure/security/guard.js'
import { Logger } from '../../infrastructure/io/logger/index.js'
import type { NotificationsConfig } from '../../../types/index.js'

export class WebhookNotifier {
  private logger: Logger
  private lastNotify: number = 0

  constructor(
    private readonly config: NotificationsConfig,
    logger?: Logger
  ) {
    this.logger = logger || new Logger()
  }

  /**
   * Send a notification to the configured webhook.
   */
  async notify(payload: NotificationPayload): Promise<void> {
    const url = this.config.webhookUrl
    if (!url) return

    // ─── SSRF Protection ────────────────────────────────────────────────────
    if (!SecurityGuard.isSafeUrl(url)) {
      await this.logger.warn(`[SECURITY] Blocked webhook to unsafe URL: ${url} (SSRF Protection) [UE-02000005]`)
      return
    }

    // ─── Rate Limiting ──────────────────────────────────────────────────────
    const rpm = this.config.rateLimit ?? 10
    const minInterval = 60_000 / rpm
    const now = Date.now()
    if (now - this.lastNotify < minInterval) {
      await this.logger.info(`[SECURITY] Webhook rate limit throttled. Next allowed in ${Math.round((minInterval - (now - this.lastNotify))/1000)}s`)
      return
    }

    try {
      const body = FormatterRegistry.format(url, payload)
      
      const response = await fetch(url, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
        signal:  AbortSignal.timeout(8_000),
      })

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'No error body')
        throw new Error(`Webhook HTTP ${response.status}: ${errorText.slice(0, 100)}`)
      }
      
      this.lastNotify = Date.now()
    } catch (err) {
      throw new Error(`WebhookNotifier: Failed to send notification: ${sanitizeEngineError(err)}`)
    }
  }
}
