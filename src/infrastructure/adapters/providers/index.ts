import type { Logger } from '../../io/logger/index.js'
import type { ProviderResponse, HistoryTurn } from './types.js'
import { DEFAULT_MODELS } from './helpers.js'
import { inferOpenAI } from './openai.js'
import { inferClaude } from './claude.js'
import { inferGemini } from './gemini.js'
import { inferOllama } from './ollama.js'
import { inferDeepSeek } from './deepseek.js'
import { inferMistral } from './mistral.js'
import { inferGroq } from './groq.js'
import { sanitizeEngineError } from '../../utils/llm-error.js'

export type { ProviderResponse }

export class ExternalProviders {
  private logger: Logger

  constructor(logger: Logger) {
    this.logger = logger
  }

  async infer(params: {
    prompt: string,
    provider: 'openai' | 'claude' | 'gemini' | 'ollama' | 'deepseek' | 'mistral' | 'groq',
    model?: string,
    maxTokens?: number,
    onToken?: (token: string) => void,
    apiKeyOverride?: string,
    system?: string,
    history?: HistoryTurn[],
    jsonMode?: boolean,
  }): Promise<ProviderResponse> {
    const resolvedModel = params.model || DEFAULT_MODELS[params.provider] || 'default'
    const maxTokens = params.maxTokens ?? 512
    this.logger.info(`External: ${params.provider} / ${resolvedModel} — ${maxTokens} max_tokens — json=${!!params.jsonMode}`)

    try {
      let result: ProviderResponse
      switch (params.provider) {
        case 'openai':   result = await inferOpenAI(this.logger, params.prompt, resolvedModel, maxTokens, params.onToken, params.apiKeyOverride, params.system, params.history, params.jsonMode); break
        case 'claude':   result = await inferClaude(this.logger, params.prompt, resolvedModel, maxTokens, params.onToken, params.apiKeyOverride, params.system, params.history, params.jsonMode); break
        case 'gemini':   result = await inferGemini(this.logger, params.prompt, resolvedModel, maxTokens, params.onToken, params.apiKeyOverride, params.system, params.history, params.jsonMode); break
        case 'ollama':   result = await inferOllama(this.logger, params.prompt, resolvedModel, maxTokens, params.onToken, params.system, params.history, params.jsonMode); break
        case 'deepseek': result = await inferDeepSeek(this.logger, params.prompt, resolvedModel, maxTokens, params.onToken, params.apiKeyOverride, params.system, params.history, params.jsonMode); break
        case 'mistral':  result = await inferMistral(this.logger, params.prompt, resolvedModel, maxTokens, params.onToken, params.apiKeyOverride, params.system, params.history, params.jsonMode); break
        case 'groq':     result = await inferGroq(this.logger, params.prompt, resolvedModel, maxTokens, params.onToken, params.apiKeyOverride, params.system, params.history, params.jsonMode); break
        default:       throw new Error(`Unknown provider: ${params.provider}`)
      }
      if (!result.tokensUsed || result.tokensUsed === 0) {
        result.tokensUsed = Math.ceil(((params.system?.length ?? 0) + params.prompt.length + result.content.length) / 4)
      }
      return result
    } catch (error) {
      const msg = sanitizeEngineError(error)
      this.logger.error(`External provider ${params.provider} failed: ${msg}`)
      throw new Error(`Provider ${params.provider} failed: ${msg}`)
    }
  }

  async checkProviderAvailability(provider: string): Promise<boolean> {
    try {
      switch (provider) {
        case 'openai':   return !!process.env.OPENAI_API_KEY
        case 'claude':   return !!process.env.ANTHROPIC_API_KEY
        case 'gemini':   return !!process.env.GOOGLE_API_KEY
        case 'deepseek': return !!process.env.DEEPSEEK_API_KEY
        case 'mistral':  return !!process.env.MISTRAL_API_KEY
        case 'groq':     return !!process.env.GROQ_API_KEY
        case 'ollama': {
          const baseUrl = process.env.OLLAMA_API ?? 'http://localhost:11434'
          const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(2000) })
          return res.ok
        }
        default: return false
      }
    } catch { return false }
  }

  async getAvailableProviders(): Promise<string[]> {
    const checks = await Promise.all(
      ['openai', 'claude', 'gemini', 'ollama', 'deepseek', 'mistral', 'groq'].map(async p => ({
        p, ok: await this.checkProviderAvailability(p),
      }))
    )
    const available = checks.filter(c => c.ok).map(c => c.p)
    this.logger.info(`Available external providers: ${available.join(', ') || 'none'}`)
    return available
  }
}
