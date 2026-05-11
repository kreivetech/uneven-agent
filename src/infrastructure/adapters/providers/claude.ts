import type { Logger } from '../../io/logger/index.js'
import type { ProviderResponse, ClaudeResponse, HistoryTurn } from './types.js'
import { humanizeError } from './helpers.js'

export async function inferClaude(
  logger: Logger,
  prompt: string,
  model: string,
  maxTokens: number,
  onToken?: (token: string) => void,
  apiKeyOverride?: string,
  system?: string,
  history?: HistoryTurn[],
  jsonMode?: boolean,
): Promise<ProviderResponse> {
  const apiKey = apiKeyOverride || process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set')

  logger.debug(`Claude: POST /v1/messages model=${model} stream=${!!onToken}`)

  const messages = [
    ...(history ?? []).map(t => ({ role: t.role, content: t.content })),
    { role: 'user' as const, content: prompt },
  ]

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(60_000),
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      ...(system ? { system } : {}),
      messages,
      stream: !!onToken,
    }),
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error(humanizeError('claude', res.status, err))
  }

  if (onToken && res.body) {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let fullContent = '', buffer = '', tokensUsed = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const dataStr = line.slice(6).trim()
          try {
            const data = JSON.parse(dataStr)
            
            // Capture usage from message_start or message_delta (cumulative)
            if (data.message?.usage) {
              tokensUsed = (data.message.usage.input_tokens ?? 0) + (data.message.usage.output_tokens ?? 0)
            } else if (data.usage) {
              // message_delta style usage
              // In 2026, message_delta usage is often cumulative total
              tokensUsed = (data.usage.input_tokens ?? tokensUsed) + (data.usage.output_tokens ?? 0)
              // Note: if input_tokens is missing in delta, keep the one from start
            }

            if (data.type === 'content_block_delta') {
              const token = data.delta?.text ?? ''
              if (token) { fullContent += token; onToken(token) }
            }
          } catch { /* ignore partial/meta events */ }
        }
      }
    } finally { reader.cancel() }
    return { content: fullContent, tokensUsed, model, provider: 'claude' }
  }

  const data = await res.json() as ClaudeResponse
  const content = data.content.filter(b => b.type === 'text').map(b => b.text).join('')
  const tokensUsed = (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0)
  return { content, tokensUsed, model: data.model ?? model, provider: 'claude' }
}
