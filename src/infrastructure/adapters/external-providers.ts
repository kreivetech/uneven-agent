/**
 * External LLM provider integrations - Phase 5
 *
 * Supports: OpenAI, Claude (Anthropic), Gemini (Google), Ollama
 * Uses native Node.js fetch — no extra packages required.
 */

import { Logger } from '../io/logger/index.js'

export interface ProviderResponse {
  content: string
  tokensUsed: number
  model: string
  provider: string
}

// ─── Error extractor ─────────────────────────────────────────────────────────

/**
 * Extract a short, human-readable message from a raw API error response.
 * Falls back to the raw text if it can't be parsed.
 */
function extractErrorMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw)
    // OpenAI / Anthropic: { error: { message: "..." } }
    // Gemini:             { error: { message: "..." } }
    const msg: string = parsed?.error?.message ?? parsed?.message ?? ''
    if (msg) {
      // Keep only the first sentence (stops at \n or .)
      const first = msg.split(/\n|\.\s/)[0].trim()
      return first.length > 200 ? first.slice(0, 200) + '…' : first
    }
  } catch {
    // not JSON — return truncated raw text
  }
  return raw.length > 200 ? raw.slice(0, 200) + '…' : raw
}

/**
 * Humanize API errors with actionable advice in English.
 */
function humanizeError(provider: string, status: number, rawBody: string): string {
  const technical = extractErrorMessage(rawBody)
  const p = provider.charAt(0).toUpperCase() + provider.slice(1)

  switch (status) {
    case 429:
      return `Your API quota or rate limit for ${p} has been reached. Please try again later or switch to Local mode (run \`uneven init\` and select option 1).`
    case 401:
      return `Invalid API key for ${p}. Please check your environment variables or your \`uneven.config.ts\` file.`
    case 404:
      return `The requested model was not found on ${p}. Check the model name in your \`uneven.config.ts\`.`
    case 503:
      return `${p} servers are currently overloaded due to high demand. Please wait a few seconds and try again.`
    case 400:
      if (rawBody.toLowerCase().includes('safety') || rawBody.toLowerCase().includes('filter')) {
        return `The request was blocked by ${p}'s safety filters.`
      }
      return `${p} HTTP ${status}: ${technical}`
    default:
      return `${p} HTTP ${status}: ${technical}`
  }
}

// ─── Response shapes ─────────────────────────────────────────────────────────

interface OpenAIResponse {
  choices: Array<{ message: { content: string } }>
  usage: { total_tokens: number }
  model: string
}

interface ClaudeResponse {
  content: Array<{ type: string; text: string }>
  usage: { input_tokens: number; output_tokens: number }
  model: string
}

interface GeminiCandidate {
  content: { parts: Array<{ text: string }> }
}

interface GeminiResponse {
  candidates: GeminiCandidate[]
  usageMetadata?: { totalTokenCount: number }
}

interface OllamaResponse {
  response: string
  model: string
  eval_count?: number
  prompt_eval_count?: number
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

const DEFAULT_MODELS: Record<string, string> = {
  openai: 'gpt-4o-mini',
  claude: 'claude-sonnet-4-6',
  gemini: 'gemini-2.5-flash',
  ollama: 'llama4',
}

// ─── Main class ──────────────────────────────────────────────────────────────

export class ExternalProviders {
  private logger: Logger

  constructor(logger: Logger) {
    this.logger = logger
  }

  /**
   * Route inference to the configured external provider
   */
  async infer(
    prompt: string,
    provider: 'openai' | 'claude' | 'gemini' | 'ollama',
    model: string,
    maxTokens: number = 512,
    onToken?: (token: string) => void,
    apiKeyOverride?: string
  ): Promise<ProviderResponse> {
    const resolvedModel = model || DEFAULT_MODELS[provider] || 'default'
    this.logger.info(`External: ${provider} / ${resolvedModel} — ${maxTokens} max_tokens`)

    try {
      switch (provider) {
        case 'openai':  return await this.inferOpenAI(prompt, resolvedModel, maxTokens, onToken, apiKeyOverride)
        case 'claude':  return await this.inferClaude(prompt, resolvedModel, maxTokens, onToken, apiKeyOverride)
        case 'gemini':  return await this.inferGemini(prompt, resolvedModel, maxTokens, onToken, apiKeyOverride)
        case 'ollama':  return await this.inferOllama(prompt, resolvedModel, maxTokens, onToken)
        default:        throw new Error(`Unknown provider: ${provider}`)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error(`External provider ${provider} failed: ${message}`)
      throw new Error(`Provider ${provider} failed: ${message}`)
    }
  }

  // ─── OpenAI ────────────────────────────────────────────────────────────────

  private async inferOpenAI(
    prompt: string,
    model: string,
    maxTokens: number,
    onToken?: (token: string) => void,
    apiKeyOverride?: string
  ): Promise<ProviderResponse> {
    const apiKey = apiKeyOverride || process.env.OPENAI_API_KEY
    if (!apiKey) throw new Error('OPENAI_API_KEY is not set')

    this.logger.debug(`OpenAI: POST /v1/chat/completions model=${model} stream=${!!onToken}`)

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(60_000),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: maxTokens,
        temperature: 0.3,
        stream: !!onToken,
      }),
    })

    if (!res.ok) {
      const err = await res.text()
      throw new Error(humanizeError('openai', res.status, err))
    }

    if (onToken && res.body) {
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let fullContent = ''
      let streamDone = false
      while (!streamDone) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value)
        for (const line of chunk.split('\n')) {
          if (line.startsWith('data: ')) {
            const dataStr = line.slice(6).trim()
            if (dataStr === '[DONE]') { streamDone = true; break }
            try {
              const data = JSON.parse(dataStr)
              const token = data.choices[0]?.delta?.content ?? ''
              if (token) {
                fullContent += token
                onToken(token)
              }
            } catch { /* ignore partial JSON */ }
          }
        }
      }
      return { content: fullContent, tokensUsed: 0, model, provider: 'openai' }
    }

    const data = await res.json() as OpenAIResponse
    const content = data.choices[0]?.message?.content ?? ''
    return {
      content,
      tokensUsed: data.usage?.total_tokens ?? 0,
      model: data.model ?? model,
      provider: 'openai',
    }
  }

  // ─── Claude (Anthropic) ────────────────────────────────────────────────────

  private async inferClaude(
    prompt: string,
    model: string,
    maxTokens: number,
    onToken?: (token: string) => void,
    apiKeyOverride?: string
  ): Promise<ProviderResponse> {
    const apiKey = apiKeyOverride || process.env.ANTHROPIC_API_KEY
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set')

    this.logger.debug(`Claude: POST /v1/messages model=${model} stream=${!!onToken}`)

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
        messages: [{ role: 'user', content: prompt }],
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
      let fullContent = ''
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const dataStr = line.slice(6).trim()
            try {
              const data = JSON.parse(dataStr)
              if (data.type === 'content_block_delta') {
                const token = data.delta?.text ?? ''
                fullContent += token
                onToken(token)
              }
            } catch { /* ignore partial/meta events */ }
          }
        }
      }
      return { content: fullContent, tokensUsed: 0, model, provider: 'claude' }
    }

    const data = await res.json() as ClaudeResponse
    const content = data.content
      .filter(b => b.type === 'text')
      .map(b => b.text)
      .join('')

    const tokensUsed = (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0)
    return { content, tokensUsed, model: data.model ?? model, provider: 'claude' }
  }

  // ─── Google Gemini ─────────────────────────────────────────────────────────

  private async inferGemini(
    prompt: string,
    model: string,
    maxTokens: number,
    onToken?: (token: string) => void,
    apiKeyOverride?: string
  ): Promise<ProviderResponse> {
    const apiKey = apiKeyOverride || process.env.GOOGLE_API_KEY
    if (!apiKey) throw new Error('GOOGLE_API_KEY is not set')

    const action = onToken ? 'streamGenerateContent' : 'generateContent'
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:${action}`
    this.logger.debug(`Gemini: POST models/${model}:${action}`)

    const res = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(60_000),
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: maxTokens,
          temperature: 0.3,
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
      let fullContent = ''
      let buffer = ''
      const marker = '"text": "'

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        let markerIdx = buffer.indexOf(marker)
        while (markerIdx !== -1) {
          const startIdx = markerIdx + marker.length
          let endIdx = -1

          // Search for closing quote, respecting escaped quotes \".
          // Count consecutive backslashes before the quote — if odd, the quote
          // is escaped; if even (including zero), the quote closes the string.
          for (let i = startIdx; i < buffer.length; i++) {
            if (buffer[i] === '"') {
              let backslashes = 0
              for (let j = i - 1; j >= startIdx && buffer[j] === '\\'; j--) backslashes++
              if (backslashes % 2 === 0) { endIdx = i; break }
            }
          }

          if (endIdx !== -1) {
            const token = buffer.substring(startIdx, endIdx)
            // Unescape common JSON characters
            const cleanToken = token
              .replace(/\\n/g, '\n')
              .replace(/\\"/g, '"')
              .replace(/\\t/g, '\t')

            if (cleanToken) {
              fullContent += cleanToken
              onToken(cleanToken)
            }

            // Consume buffer up to this point to avoid re-processing
            buffer = buffer.substring(endIdx + 1)
            markerIdx = buffer.indexOf(marker)
          } else {
            // Found start of text but not the end yet — wait for next chunk
            break
          }
        }
      }
      return { content: fullContent, tokensUsed: 0, model, provider: 'gemini' }
    }

    const data = await res.json() as GeminiResponse
    const content = data.candidates
      .flatMap(c => c.content.parts)
      .map(p => p.text)
      .join('')

    const tokensUsed = data.usageMetadata?.totalTokenCount ?? 0
    return { content, tokensUsed, model, provider: 'gemini' }
  }

  // ─── Ollama (local) ────────────────────────────────────────────────────────

  private async inferOllama(
    prompt: string,
    model: string,
    maxTokens: number,
    onToken?: (token: string) => void
  ): Promise<ProviderResponse> {
    const baseUrl = process.env.OLLAMA_API ?? 'http://localhost:11434'
    const endpoint = `${baseUrl}/api/generate`

    this.logger.debug(`Ollama: POST ${endpoint} model=${model} stream=${!!onToken}`)

    const res = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(600_000), // 10 min — local inference varies widely by hardware
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        stream: !!onToken,
        options: { num_predict: maxTokens, temperature: 0.3 },
      }),
    })

    if (!res.ok) {
      const err = await res.text()
      if (res.status === 404) {
        throw new Error(`Ollama model '${model}' not found. Run: \`ollama pull ${model}\``)
      }
      throw new Error(humanizeError('ollama', res.status, err))
    }

    if (onToken && res.body) {
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let fullContent = ''
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''

        for (const line of lines) {
          if (!line.trim()) continue
          try {
            const data = JSON.parse(line)
            const token = data.response ?? ''
            if (token) {
              fullContent += token
              onToken(token)
            }
          } catch { /* ignore partial JSON */ }
        }
      }
      return { content: fullContent, tokensUsed: 0, model, provider: 'ollama' }
    }

    const data = await res.json() as OllamaResponse
    const tokensUsed = (data.eval_count ?? 0) + (data.prompt_eval_count ?? 0)
    return {
      content: data.response,
      tokensUsed,
      model: data.model ?? model,
      provider: 'ollama',
    }
  }

  // ─── Utilities ─────────────────────────────────────────────────────────────

  /**
   * Check if a provider is available (API key present or service reachable)
   */
  async checkProviderAvailability(provider: string): Promise<boolean> {
    try {
      switch (provider) {
        case 'openai':  return !!process.env.OPENAI_API_KEY
        case 'claude':  return !!process.env.ANTHROPIC_API_KEY
        case 'gemini':  return !!process.env.GOOGLE_API_KEY
        case 'ollama': {
          const baseUrl = process.env.OLLAMA_API ?? 'http://localhost:11434'
          const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(2000) })
          return res.ok
        }
        default: return false
      }
    } catch {
      return false
    }
  }

  /**
   * List all currently available external providers
   */
  async getAvailableProviders(): Promise<string[]> {
    const checks = await Promise.all(
      ['openai', 'claude', 'gemini', 'ollama'].map(async p => ({
        p,
        ok: await this.checkProviderAvailability(p),
      }))
    )
    const available = checks.filter(c => c.ok).map(c => c.p)
    this.logger.info(`Available external providers: ${available.join(', ') || 'none'}`)
    return available
  }
}
