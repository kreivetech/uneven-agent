import {
  llmInfer,
  llmInferStream,
} from '../../../../infrastructure/adapters/bridge.js'
import { ExternalProviders } from '../../../../infrastructure/adapters/providers/index.js'
import { detectTemplate, applyTemplate, stripThinkingTokens } from './chat-template.js'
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
  ): Promise<string> {
    const brainConfig = this.ctx.config.brain
    const provider = brainConfig?.provider || 'local'
    const model = brainConfig?.model || 'llama-3.2-1b-q4'
    const maxTokens = maxTokensOverride ?? brainConfig?.maxTokens ?? 1024
    const temperature = brainConfig?.temperature ?? 0.0
    const timeoutMs = (brainConfig?.local as any)?.inferTimeoutMs
      ?? Math.max(300_000, maxTokens * 1_200)

    const withTimeout = <T>(p: Promise<T>): Promise<T> =>
      Promise.race([
        p,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`LLM inference timed out after ${timeoutMs}ms`)), timeoutMs)
        ),
      ])

    if (provider === 'local') {
      const threads = brainConfig?.local?.threads ?? 4
      const template = detectTemplate(model)
      const prompt = system
        ? applyTemplate(template, system, history, user)
        : user

      const isDeepSeek = model.toLowerCase().startsWith('deepseek')

      let content: string
      if (onToken) {
        const result = await withTimeout(llmInferStream(prompt, onToken, maxTokens, threads, temperature))
        content = result.content
      } else {
        const result = await withTimeout(llmInfer(prompt, maxTokens, threads, temperature))
        content = result.content
      }

      return isDeepSeek ? stripThinkingTokens(content) : content
    } else {
      const extProviders = new ExternalProviders(this.ctx.logger)
      const apiKey = brainConfig?.apiKey
      const result = await withTimeout(extProviders.infer(user, provider as any, model, maxTokens, onToken, apiKey, system, history))
      return result.content
    }
  }
}
