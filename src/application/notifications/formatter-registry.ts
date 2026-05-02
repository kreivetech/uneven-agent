import type { WebhookProvider, WebhookFormatter, NotificationPayload } from '../../interfaces/index.js'
import { SlackFormatter } from './formatters/slack.js'
import { DiscordFormatter } from './formatters/discord.js'
import { GenericFormatter } from './formatters/generic.js'

/**
 * FormatterRegistry — Manages the selection and execution of webhook formatters.
 * Automatically detects the provider from the webhook URL.
 */
export class FormatterRegistry {
  private static formatters: WebhookFormatter[] = [
    SlackFormatter,
    DiscordFormatter,
    GenericFormatter
  ]

  /**
   * Detects the provider and formats the payload.
   */
  static format(url: string, payload: NotificationPayload): object {
    const provider = this.detectProvider(url)
    const formatter = this.formatters.find(f => f.provider === provider) ?? GenericFormatter
    return formatter.format(payload)
  }

  /**
   * Detects the webhook provider from the URL.
   */
  private static detectProvider(url: string): WebhookProvider {
    if (url.includes('discord.com/api/webhooks') || url.includes('discordapp.com')) return 'discord'
    if (url.includes('hooks.slack.com')) return 'slack'
    return 'generic'
  }
}
