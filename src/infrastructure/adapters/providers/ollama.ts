import type { Logger } from '../../io/logger/index.js'
import type { ProviderResponse, OllamaChatResponse, HistoryTurn } from './types.js'
import { humanizeError } from './helpers.js'

export async function inferOllama(
  logger: Logger,
  prompt: string,
  model: string,
  maxTokens: number,
  onToken?: (token: string) => void,
  system?: string,
  history?: HistoryTurn[],
  jsonMode?: boolean,
): Promise<ProviderResponse> {
  const baseUrl = process.env.OLLAMA_API ?? 'http://localhost:11434'
  const endpoint = `${baseUrl}/api/chat`

  logger.debug(`Ollama: POST ${endpoint} model=${model} stream=${!!onToken}`)

  const messages = [
    ...(system ? [{ role: 'system', content: system }] : []),
    ...(history ?? []).map(t => ({ role: t.role, content: t.content })),
    { role: 'user', content: prompt },
  ]

  const res = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(600_000), // 10 min — local inference varies by hardware
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      stream: !!onToken,
      ...(jsonMode ? { format: 'json' } : {}),
      options: { num_predict: maxTokens, temperature: 0.3 },
    }),
  })

  if (!res.ok) {
    const err = await res.text()
    if (res.status === 404) throw new Error(`Ollama model '${model}' not found. Run: \`ollama pull ${model}\``)
    throw new Error(humanizeError('ollama', res.status, err))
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
          if (!line.trim()) continue
          try {
            const data = JSON.parse(line)
            if (data.eval_count !== undefined || data.prompt_eval_count !== undefined) {
              tokensUsed = (data.eval_count ?? 0) + (data.prompt_eval_count ?? 0)
            }
            const token = data.message?.content ?? ''
            if (token) { fullContent += token; onToken(token) }
          } catch { /* ignore partial JSON */ }
        }
      }
    } finally { reader.cancel() }
    return { content: fullContent, tokensUsed, model, provider: 'ollama' }
  }

  const data = await res.json() as OllamaChatResponse
  const tokensUsed = (data.eval_count ?? 0) + (data.prompt_eval_count ?? 0)
  return { content: data.message.content, tokensUsed, model: data.model ?? model, provider: 'ollama' }
}
