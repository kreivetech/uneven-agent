/**
 * External LLM provider integrations - Phase 5
 *
 * Supports: OpenAI, Claude (Anthropic), Gemini (Google), Ollama
 * Uses native Node.js fetch — no extra packages required.
 */

import { Logger } from './logger/index.js'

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
  gemini: 'gemini-2.0-flash',
  ollama: 'llama3.2',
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
    maxTokens: number = 512
  ): Promise<ProviderResponse> {
    const resolvedModel = model || DEFAULT_MODELS[provider] || 'default'
    this.logger.info(`External: ${provider} / ${resolvedModel} — ${maxTokens} max_tokens`)

    try {
      switch (provider) {
        case 'openai':  return await this.inferOpenAI(prompt, resolvedModel, maxTokens)
        case 'claude':  return await this.inferClaude(prompt, resolvedModel, maxTokens)
        case 'gemini':  return await this.inferGemini(prompt, resolvedModel, maxTokens)
        case 'ollama':  return await this.inferOllama(prompt, resolvedModel, maxTokens)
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
    maxTokens: number
  ): Promise<ProviderResponse> {
    const apiKey = process.env.OPENAI_API_KEY
    if (!apiKey) throw new Error('OPENAI_API_KEY is not set')

    this.logger.debug(`OpenAI: POST /v1/chat/completions model=${model}`)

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
      }),
    })

    if (!res.ok) {
      const err = await res.text()
      throw new Error(`OpenAI HTTP ${res.status}: ${extractErrorMessage(err)}`)
    }

    const data = await res.json() as OpenAIResponse
    const content = data.choices[0]?.message?.content ?? ''

    this.logger.debug(`OpenAI: ${data.usage?.total_tokens ?? 0} tokens used`)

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
    maxTokens: number
  ): Promise<ProviderResponse> {
    const apiKey = process.env.ANTHROPIC_API_KEY
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set')

    this.logger.debug(`Claude: POST /v1/messages model=${model}`)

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
      }),
    })

    if (!res.ok) {
      const err = await res.text()
      throw new Error(`Anthropic HTTP ${res.status}: ${extractErrorMessage(err)}`)
    }

    const data = await res.json() as ClaudeResponse
    const content = data.content
      .filter(b => b.type === 'text')
      .map(b => b.text)
      .join('')

    const tokensUsed = (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0)
    this.logger.debug(`Claude: ${tokensUsed} tokens used`)

    return { content, tokensUsed, model: data.model ?? model, provider: 'claude' }
  }

  // ─── Google Gemini ─────────────────────────────────────────────────────────

  private async inferGemini(
    prompt: string,
    model: string,
    maxTokens: number
  ): Promise<ProviderResponse> {
    const apiKey = process.env.GOOGLE_API_KEY
    if (!apiKey) throw new Error('GOOGLE_API_KEY is not set')

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`
    this.logger.debug(`Gemini: POST models/${model}:generateContent`)

    const res = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(60_000),
      headers: { 'Content-Type': 'application/json' },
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
      throw new Error(`Gemini HTTP ${res.status}: ${extractErrorMessage(err)}`)
    }

    const data = await res.json() as GeminiResponse
    const content = data.candidates
      .flatMap(c => c.content.parts)
      .map(p => p.text)
      .join('')

    const tokensUsed = data.usageMetadata?.totalTokenCount ?? 0
    this.logger.debug(`Gemini: ${tokensUsed} tokens used`)

    return { content, tokensUsed, model, provider: 'gemini' }
  }

  // ─── Ollama (local) ────────────────────────────────────────────────────────

  private async inferOllama(
    prompt: string,
    model: string,
    maxTokens: number
  ): Promise<ProviderResponse> {
    const baseUrl = process.env.OLLAMA_API ?? 'http://localhost:11434'
    const endpoint = `${baseUrl}/api/generate`

    this.logger.debug(`Ollama: POST ${endpoint} model=${model}`)

    const res = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(60_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        options: { num_predict: maxTokens, temperature: 0.3 },
      }),
    })

    if (!res.ok) {
      const err = await res.text()
      if (res.status === 404) {
        throw new Error(`Ollama model '${model}' not found. Run: ollama pull ${model}`)
      }
      throw new Error(`Ollama HTTP ${res.status}: ${extractErrorMessage(err)}`)
    }

    const data = await res.json() as OllamaResponse
    const tokensUsed = (data.eval_count ?? 0) + (data.prompt_eval_count ?? 0)
    this.logger.debug(`Ollama: ${tokensUsed} tokens generated`)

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
