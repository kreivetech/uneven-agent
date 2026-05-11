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
  jsonMode?: boolean,
): Promise<ProviderResponse> {
  const apiKey = apiKeyOverride || process.env.GOOGLE_API_KEY
  if (!apiKey) throw new Error('GOOGLE_API_KEY is not set')

  const action = onToken ? 'streamGenerateContent' : 'generateContent'
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:${action}?key=${apiKey}`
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
    signal: AbortSignal.timeout(120_000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents,
      generationConfig: { 
        maxOutputTokens: maxTokens, 
        temperature: 0.3,
        ...(jsonMode ? { response_mime_type: 'application/json' } : {}),
      },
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
    let bracketCount = 0
    let startIdx = -1
    let inString = false
    let escaped = false

    // Gemini streamGenerateContent returns a JSON array; each element arrives as a
    // separate line prefixed with '[' or ','. Parse each line individually.
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        let safetyBreaker = 0
        for (let i = 0; i < buffer.length; i++) {
          if (safetyBreaker++ > 50000) {
            logger.warn('Gemini: safety breaker triggered, clearing buffer')
            buffer = ''
            break
          }

          const char = buffer[i]

          if (escaped) {
            escaped = false
            continue
          }

          if (char === '\\') {
            escaped = true
            continue
          }

          if (char === '"') {
            inString = !inString
            continue
          }

          if (!inString) {
            if (char === '{') {
              if (bracketCount === 0) startIdx = i
              bracketCount++
            } else if (char === '}') {
              bracketCount--
              if (bracketCount === 0 && startIdx !== -1) {
                const jsonStr = buffer.substring(startIdx, i + 1)
                try {
                  const data = JSON.parse(jsonStr)
                  const candidate = data.candidates?.[0]
                  const token = candidate?.content?.parts?.[0]?.text ?? ''
                  
                  if (token) { 
                    fullContent += token
                    onToken(token) 
                  }
                } catch (e) {
                  // Wait for more data if JSON is incomplete
                  continue
                }
                buffer = buffer.substring(i + 1)
                i = -1
                startIdx = -1
                safetyBreaker = 0
              }
            }
          }
        }
      }
    } catch (err) {
      console.error(`[Gemini Stream Error] ${err}`)
      logger.error(`Gemini Stream Error: ${err}`)
    } finally {
      reader.cancel()
    }
    return { content: fullContent, tokensUsed: 0, model, provider: 'gemini' }
  }

  const data = await res.json() as GeminiResponse
  const candidate = data.candidates?.[0]
  if (candidate?.finishReason === 'MAX_TOKENS') {
    throw new Error(humanizeError('gemini', 499, ''))
  }
  
  const content = data.candidates.flatMap(c => c.content?.parts ?? []).map(p => p.text ?? '').join('')
  const tokensUsed = data.usageMetadata?.totalTokenCount ?? 0
  return { content, tokensUsed, model, provider: 'gemini' }
}
