import {
  llmInfer,
  llmInferStream,
} from '../../../../infrastructure/adapters/bridge.js'
import { ExternalProviders } from '../../../../infrastructure/adapters/providers/index.js'
import type { EngineCtx } from '../context.js'

/**
 * EngineBrain — Encapsulates the inference logic for the engine.
 * Handles switching between local and external providers, timeouts, and streaming.
 */
export class EngineBrain {
  constructor(private ctx: EngineCtx) {}

  /**
   * Performs an inference (completion) with the configured provider.
   */
  async infer(
    prompt: string,
    onToken?: (token: string) => void,
    maxTokensOverride?: number,
  ): Promise<string> {
    const brainConfig = this.ctx.config.brain
    const provider = brainConfig?.provider || 'local'
    const model = brainConfig?.model || 'llama3.2'
    const maxTokens = maxTokensOverride ?? brainConfig?.maxTokens ?? 1024
    const temperature = brainConfig?.temperature ?? 0.0
    const timeoutMs = (brainConfig?.local as any)?.inferTimeoutMs ?? 120_000

    const withTimeout = <T>(p: Promise<T>): Promise<T> =>
      Promise.race([
        p,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`LLM inference timed out after ${timeoutMs}ms`)), timeoutMs)
        ),
      ])

    if (provider === 'local') {
      const threads = brainConfig?.local?.threads ?? 4
      if (onToken) {
        const result = await withTimeout(llmInferStream(prompt, onToken, maxTokens, threads, temperature))
        return result.content
      } else {
        const result = await withTimeout(llmInfer(prompt, maxTokens, threads, temperature))
        return result.content
      }
    } else {
      const extProviders = new ExternalProviders(this.ctx.logger)
      const apiKey = brainConfig?.apiKey
      const result = await withTimeout(extProviders.infer(prompt, provider as any, model, maxTokens, onToken, apiKey))
      return result.content
    }
  }
}
