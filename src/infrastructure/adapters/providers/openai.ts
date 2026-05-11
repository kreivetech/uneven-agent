import type { Logger } from '../../io/logger/index.js'
import type { ProviderResponse, OpenAIResponse, HistoryTurn } from './types.js'
import { humanizeError } from './helpers.js'

export async function inferOpenAI(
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
  const apiKey = apiKeyOverride || process.env.OPENAI_API_KEY
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set')

  logger.debug(`OpenAI: POST /v1/chat/completions model=${model} stream=${!!onToken}`)

  const messages = [
    ...(system ? [{ role: 'system' as const, content: system }] : []),
    ...(history ?? []).map(t => ({ role: t.role, content: t.content })),
    { role: 'user' as const, content: prompt },
  ]

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(120_000),
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
      temperature: 0.3,
      stream: !!onToken,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...(onToken ? { stream_options: { include_usage: true } } : {}),
    }),
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error(humanizeError('openai', res.status, err))
  }

  if (onToken && res.body) {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let fullContent = '', buffer = '', tokensUsed = 0
    try {
      outer: for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const dataStr = line.slice(6).trim()
          if (dataStr === '[DONE]') break outer
          try {
            const data = JSON.parse(dataStr)
            
            // Check for usage chunk (new in late 2024/2026)
            if (data.usage) {
              tokensUsed = data.usage.total_tokens
            }

            const token = data.choices?.[0]?.delta?.content ?? ''
            if (token) { fullContent += token; onToken(token) }
          } catch { /* ignore partial JSON */ }
        }
      }
    } finally { reader.cancel() }
    return { content: fullContent, tokensUsed, model, provider: 'openai' }
  }

  const data = await res.json() as OpenAIResponse
  return {
    content: data.choices[0]?.message?.content ?? '',
    tokensUsed: data.usage?.total_tokens ?? 0,
    model: data.model ?? model,
    provider: 'openai',
  }
}
