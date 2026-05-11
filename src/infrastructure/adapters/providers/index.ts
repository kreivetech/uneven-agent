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

  async infer(
    prompt: string,
    provider: 'openai' | 'claude' | 'gemini' | 'ollama' | 'deepseek' | 'mistral' | 'groq',
    model: string,
    maxTokens: number = 512,
    onToken?: (token: string) => void,
    apiKeyOverride?: string,
    system?: string,
    history?: HistoryTurn[],
    jsonMode?: boolean,
  ): Promise<ProviderResponse> {
    const resolvedModel = model || DEFAULT_MODELS[provider] || 'default'
    this.logger.info(`External: ${provider} / ${resolvedModel} — ${maxTokens} max_tokens — json=${!!jsonMode}`)

    try {
      switch (provider) {
        case 'openai':   return await inferOpenAI(this.logger, prompt, resolvedModel, maxTokens, onToken, apiKeyOverride, system, history, jsonMode)
        case 'claude':   return await inferClaude(this.logger, prompt, resolvedModel, maxTokens, onToken, apiKeyOverride, system, history, jsonMode)
        case 'gemini':   return await inferGemini(this.logger, prompt, resolvedModel, maxTokens, onToken, apiKeyOverride, system, history, jsonMode)
        case 'ollama':   return await inferOllama(this.logger, prompt, resolvedModel, maxTokens, onToken, system, history, jsonMode)
        case 'deepseek': return await inferDeepSeek(this.logger, prompt, resolvedModel, maxTokens, onToken, apiKeyOverride, system, history, jsonMode)
        case 'mistral':  return await inferMistral(this.logger, prompt, resolvedModel, maxTokens, onToken, apiKeyOverride, system, history, jsonMode)
        case 'groq':     return await inferGroq(this.logger, prompt, resolvedModel, maxTokens, onToken, apiKeyOverride, system, history, jsonMode)
        default:       throw new Error(`Unknown provider: ${provider}`)
      }
    } catch (error) {
      const msg = sanitizeEngineError(error)
      this.logger.error(`External provider ${provider} failed: ${msg}`)
      throw new Error(`Provider ${provider} failed: ${msg}`)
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
