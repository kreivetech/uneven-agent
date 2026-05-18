import {
  llmInfer,
  llmInferStream,
} from '../../../../infrastructure/adapters/bridge.js'
import { ExternalProviders } from '../../../../infrastructure/adapters/providers/index.js'
import { detectTemplate, applyTemplate, stripThinkingTokens } from './chat-template.js'
import { ProtocolLoader } from '../../../../infrastructure/utils/protocol-loader.js'
import { ROUTER_SYSTEM } from './prompts.js'
import type { EngineCtx } from '../context.js'
import type { ChatTurn } from './chat-template.js'

export class EngineBrain {
  constructor(private ctx: EngineCtx) {}

  async infer(
    user: string,
    onToken?: (token: string) => void,
    maxTokensOverride?: number,
    system?: string,
    history: ChatTurn[] = [],
    jsonMode?: boolean,
  ): Promise<string> {
    const brainConfig = this.ctx.config.brain
    const provider = brainConfig?.provider || 'local'
    const model = brainConfig?.model || 'llama-3.2-1b-q4'
    const maxTokens = maxTokensOverride ?? brainConfig?.maxTokens ?? 1024
    const temperature = brainConfig?.temperature ?? 0.0
    const timeoutMs = (brainConfig?.local as any)?.inferTimeoutMs
      ?? Math.max(300_000, maxTokens * 1_200)

    const withTimeout = <T>(p: Promise<T>): Promise<T> => {
      let timer: NodeJS.Timeout
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`LLM inference timed out after ${timeoutMs}ms`)), timeoutMs)
      })
      return Promise.race([p, timeoutPromise]).finally(() => clearTimeout(timer))
    }

    // Load implicit protocols (UNEVEN_*.md) to ensure the AI always follows project laws.
    // We skip this for routing calls to save tokens and avoid confusing the router.
    const isRouter = system === ROUTER_SYSTEM
    const protocols = isRouter ? '' : await ProtocolLoader.loadAll(this.ctx.projectRoot)
    const effectiveSystem = (system || '') + protocols

    if (provider === 'local') {
      const threads = brainConfig?.local?.threads ?? 4
      const template = detectTemplate(model)
      const prompt = effectiveSystem
        ? applyTemplate(template, effectiveSystem, history, user)
        : user

      const isDeepSeek = model.toLowerCase().startsWith('deepseek')

      let content: string
      if (onToken) {
        const result = await withTimeout(llmInferStream(prompt, onToken, maxTokens, threads, temperature))
        content = result.content
        this.ctx.lastTokensUsed = result.tokens_used
        this.ctx.totalTokensUsed = (this.ctx.totalTokensUsed || 0) + result.tokens_used
      } else {
        const result = await withTimeout(llmInfer(prompt, maxTokens, threads, temperature))
        content = result.content
        this.ctx.lastTokensUsed = result.tokens_used
        this.ctx.totalTokensUsed = (this.ctx.totalTokensUsed || 0) + result.tokens_used
      }

      return isDeepSeek ? stripThinkingTokens(content) : content
    } else {
      const extProviders = new ExternalProviders(this.ctx.logger)
      const apiKey = brainConfig?.apiKey
      const result = await withTimeout(extProviders.infer({
        prompt: user,
        provider: provider as any,
        model,
        maxTokens,
        onToken,
        apiKeyOverride: apiKey,
        system: effectiveSystem,
        history,
        jsonMode
      }))
      this.ctx.lastTokensUsed = result.tokensUsed
      this.ctx.totalTokensUsed = (this.ctx.totalTokensUsed || 0) + result.tokensUsed
      return result.content
    }
  }
}
