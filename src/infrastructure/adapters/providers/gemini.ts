import type { Logger } from '../../io/logger/index.js'
import type { ProviderResponse, GeminiResponse, HistoryTurn } from './types.js'
import { humanizeError } from './helpers.js'

export async function inferGemini(
  logger: Logger,
  prompt: string,
  model: string,
  maxTokens: number,
  onToken?: (token: string) => void,
  apiKeyOverride?: string,
  system?: string,
  history?: HistoryTurn[],
): Promise<ProviderResponse> {
  const apiKey = apiKeyOverride || process.env.GOOGLE_API_KEY
  if (!apiKey) throw new Error('GOOGLE_API_KEY is not set')

  const action = onToken ? 'streamGenerateContent' : 'generateContent'
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:${action}`
  logger.debug(`Gemini: POST models/${model}:${action}`)

  // Gemini uses "model" role (not "assistant") for prior AI turns.
  const contents = [
    ...(history ?? []).map(t => ({
      role: t.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: t.content }],
    })),
    { role: 'user', parts: [{ text: prompt }] },
  ]

  const res = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(60_000),
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey },
    body: JSON.stringify({
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents,
      generationConfig: { maxOutputTokens: maxTokens, temperature: 0.3 },
    }),
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error(humanizeError('gemini', res.status, err))
  }

  if (onToken && res.body) {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let fullContent = '', buffer = ''

    // Gemini streamGenerateContent returns a JSON array; each element arrives as a
    // separate line prefixed with '[' or ','. Parse each line individually.
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || trimmed === '[' || trimmed === ']') continue
          const jsonStr = trimmed.startsWith(',') ? trimmed.slice(1).trim() : trimmed
          try {
            const data = JSON.parse(jsonStr)
            const candidate = data.candidates?.[0]
            const token = candidate?.content?.parts?.[0]?.text ?? ''
            
            if (token) { 
              fullContent += token
              onToken(token) 
            } else if (candidate?.finishReason && candidate.finishReason !== 'STOP') {
              logger.warn(`Gemini: stream stopped prematurely (reason=${candidate.finishReason})`)
              if (candidate.safetyRatings) {
                const triggered = candidate.safetyRatings.filter((r: any) => r.probability !== 'NEGLIGIBLE')
                if (triggered.length > 0) {
                  logger.warn(`Gemini: safety ratings: ${JSON.stringify(triggered)}`)
                }
              }
            }
          } catch { /* incomplete line — wait for next chunk */ }
        }
      }
    } finally { reader.cancel() }
    return { content: fullContent, tokensUsed: 0, model, provider: 'gemini' }
  }

  const data = await res.json() as GeminiResponse
  const content = data.candidates.flatMap(c => c.content?.parts ?? []).map(p => p.text ?? '').join('')
  const tokensUsed = data.usageMetadata?.totalTokenCount ?? 0
  return { content, tokensUsed, model, provider: 'gemini' }
}
